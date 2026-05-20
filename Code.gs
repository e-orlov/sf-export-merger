// ============================================================
// SF Export Merger — Screaming Frog → Looker Studio Data Merge
// ============================================================

const CONTROL_FILE_NAME = '_sf_import_control';
const OUTPUT_PREFIX     = 'looker_datasource_';
const OUTPUT_TAB_NAME   = 'data';
const MIME_SPREADSHEET  = 'application/vnd.google-apps.spreadsheet';
const TRIGGER_FUNCTION  = 'runScheduledImport';
const PROP_FOLDER_ID    = 'project_folder_id';
const PROP_CONTROL_ID   = 'control_spreadsheet_id';

const SHEET = {
  SETTINGS : 'settings',
  REGISTRY : 'output_registry',
  LOG      : 'import_log',
  ERRORS   : 'errors'
};

const SETTINGS_HEADERS = ['key', 'value', 'updated_at'];

const REGISTRY_HEADERS = [
  'source_file_name', 'output_file_name', 'output_spreadsheet_id',
  'output_spreadsheet_url', 'output_tab_name', 'created_at', 'updated_at'
];

const LOG_HEADERS = [
  'source_file_id', 'source_file_name', 'source_file_url',
  'source_created_at', 'source_created_date',
  'timestamp_folder_id', 'timestamp_folder_name',
  'output_file_name', 'output_spreadsheet_id', 'output_tab_name',
  'imported_at', 'row_count', 'status', 'message'
];

const ERROR_HEADERS = [
  'error_at', 'stage', 'source_file_id', 'source_file_name',
  'timestamp_folder_id', 'timestamp_folder_name', 'message', 'stack'
];

// ============================================================
// MENU & SIDEBAR
// ============================================================

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('SF Export Merger')
    .addItem('Open Setup',     'showSidebar')
    .addItem('Run Import Now', 'runImportFromMenu')
    .addSeparator()
    .addItem('Remove Triggers', 'removeImportTriggers')
    .addToUi();
}

function showSidebar() {
  const html = HtmlService.createHtmlOutputFromFile('Sidebar')
    .setTitle('SF Export Merger')
    .setWidth(320);
  SpreadsheetApp.getUi().showSidebar(html);
}

function getSettingsForSidebar() {
  try {
    const props     = PropertiesService.getScriptProperties();
    const controlId = props.getProperty(PROP_CONTROL_ID);
    if (!controlId) return { ok: true, settings: {} };

    const ss       = SpreadsheetApp.openById(controlId);
    const settings = loadSettings(ss);
    return { ok: true, settings: settings };
  } catch (e) {
    return { ok: true, settings: {} };
  }
}

// ============================================================
// SIDEBAR ACTIONS
// ============================================================

function saveSettingsFromSidebar(payload) {
  try {
    const folderUrl        = (payload.folderUrl || '').trim();
    const triggerFrequency = payload.triggerFrequency || 'manual';

    if (!folderUrl) {
      return { ok: false, message: 'Please enter a project folder URL.' };
    }

    const folderId = extractFolderIdFromUrl(folderUrl);
    if (!folderId) {
      return { ok: false, message: 'Invalid folder URL. Expected: https://drive.google.com/drive/folders/…' };
    }

    let projectFolder;
    try {
      projectFolder = DriveApp.getFolderById(folderId);
    } catch (e) {
      return { ok: false, message: 'Project folder not found or no access. Please check the URL.' };
    }

    let controlSS;
    try {
      controlSS = getOrCreateControlSpreadsheet(projectFolder);
    } catch (e) {
      return { ok: false, message: 'Could not create control file: ' + e.message };
    }

    const settings = {
      project_folder_url    : folderUrl,
      project_folder_id     : folderId,
      trigger_frequency     : triggerFrequency,
      control_spreadsheet_id: controlSS.getId(),
      last_saved_at         : new Date().toISOString()
    };
    saveSettings(controlSS, settings);

    const props = PropertiesService.getScriptProperties();
    props.setProperties({
      [PROP_FOLDER_ID] : folderId,
      [PROP_CONTROL_ID]: controlSS.getId()
    });

    deleteExistingImportTriggers();
    if (triggerFrequency === 'daily') {
      createOrUpdateTrigger('daily');
    } else if (triggerFrequency === 'weekly') {
      createOrUpdateTrigger('weekly');
    }

    const folderName     = projectFolder.getName();
    const subfolderCount = findTimestampFolders(projectFolder).length;
    const triggerMsg     = triggerFrequency === 'manual'
      ? 'No trigger set.'
      : (triggerFrequency === 'daily' ? 'Daily trigger set.' : 'Weekly trigger set.');

    return {
      ok     : true,
      message: 'Settings saved. Folder: "' + folderName + '" (' + subfolderCount + ' subfolders). ' + triggerMsg
    };
  } catch (e) {
    return { ok: false, message: 'Error: ' + e.message };
  }
}

function saveSettingsAndRunImportFromSidebar(payload) {
  const saveResult = saveSettingsFromSidebar(payload);
  if (!saveResult.ok) return saveResult;

  try {
    const importResult = runImport();
    return Object.assign({}, importResult, {
      message: saveResult.message + '\n' + importResult.message
    });
  } catch (e) {
    return { ok: false, message: 'Settings saved, import failed: ' + e.message };
  }
}

function runImportFromSidebar() {
  try {
    return runImport();
  } catch (e) {
    return { ok: false, message: e.message };
  }
}

// ============================================================
// MENU ACTIONS
// ============================================================

function runImportFromMenu() {
  try {
    const result = runImport();
    SpreadsheetApp.getUi().alert('Import', result.message, SpreadsheetApp.getUi().ButtonSet.OK);
  } catch (e) {
    SpreadsheetApp.getUi().alert('Error', e.message, SpreadsheetApp.getUi().ButtonSet.OK);
  }
}

function runScheduledImport() {
  try {
    runImport();
  } catch (e) {
    const props     = PropertiesService.getScriptProperties();
    const controlId = props.getProperty(PROP_CONTROL_ID);
    if (controlId) {
      try {
        const ss = SpreadsheetApp.openById(controlId);
        logError(ss, {
          errorAt            : new Date(),
          stage              : 'scheduled_trigger',
          sourceFileId       : '',
          sourceFileName     : '',
          timestampFolderId  : '',
          timestampFolderName: '',
          message            : e.message,
          stack              : e.stack || ''
        });
      } catch (_) {}
    }
  }
}

function removeImportTriggers() {
  deleteExistingImportTriggers();
  SpreadsheetApp.getUi().alert('Triggers Removed', 'All import triggers have been removed.', SpreadsheetApp.getUi().ButtonSet.OK);
}

// ============================================================
// CORE IMPORT
// ============================================================

function runImport() {
  const props    = PropertiesService.getScriptProperties();
  const folderId = props.getProperty(PROP_FOLDER_ID);

  if (!folderId) {
    throw new Error('No project folder ID saved. Please open Setup and save your settings.');
  }

  let projectFolder;
  try {
    projectFolder = DriveApp.getFolderById(folderId);
  } catch (e) {
    throw new Error('Project folder not accessible. Please check the URL in Setup. (' + e.message + ')');
  }

  let controlSS;
  try {
    controlSS = getOrCreateControlSpreadsheet(projectFolder);
  } catch (e) {
    throw new Error('Control file not accessible: ' + e.message);
  }

  const importedIds = loadImportLog(controlSS);
  const registry    = loadOutputRegistry(controlSS);
  const folders     = findTimestampFolders(projectFolder);

  if (folders.length === 0) {
    return {
      ok: true, message: 'No timestamp subfolders found.',
      importedFiles: 0, skippedFiles: 0, createdOutputs: 0, errors: 0
    };
  }

  let imported = 0, skipped = 0, created = 0, errors = 0;
  const tz = Session.getScriptTimeZone();

  for (var fi = 0; fi < folders.length; fi++) {
    const folder      = folders[fi];
    const sourceFiles = findSourceSpreadsheets(folder);

    for (var si = 0; si < sourceFiles.length; si++) {
      const sourceFile = sourceFiles[si];
      const fileId     = sourceFile.getId();

      if (importedIds.has(fileId)) {
        skipped++;
        continue;
      }

      const sourceFileName = sourceFile.getName();
      const dateCreated    = sourceFile.getDateCreated();
      const crawlDate      = Utilities.formatDate(dateCreated, tz, 'yyyy-MM-dd');
      const crawlDatetime  = Utilities.formatDate(dateCreated, tz, 'yyyy-MM-dd HH:mm:ss');

      try {
        const createResult = getOrCreateOutputSpreadsheet(
          projectFolder, sourceFileName, registry, controlSS
        );
        if (createResult.isNew) created++;

        const result = importSourceFile(
          sourceFile, createResult.outputInfo, crawlDate, crawlDatetime
        );

        importedIds.add(fileId);

        logImport(controlSS, {
          sourceFileId        : fileId,
          sourceFileName      : sourceFileName,
          sourceFileUrl       : sourceFile.getUrl(),
          sourceCreatedAt     : crawlDatetime,
          sourceCreatedDate   : crawlDate,
          timestampFolderId   : folder.getId(),
          timestampFolderName : folder.getName(),
          outputFileName      : createResult.outputInfo.outputFileName,
          outputSpreadsheetId : createResult.outputInfo.spreadsheetId,
          outputTabName       : OUTPUT_TAB_NAME,
          importedAt          : Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm:ss'),
          rowCount            : result.rowCount,
          status              : result.status,
          message             : ''
        });

        imported++;
      } catch (e) {
        errors++;
        logError(controlSS, {
          errorAt            : new Date(),
          stage              : 'import',
          sourceFileId       : fileId,
          sourceFileName     : sourceFileName,
          timestampFolderId  : folder.getId(),
          timestampFolderName: folder.getName(),
          message            : e.message,
          stack              : e.stack || ''
        });
      }
    }
  }

  const existingSettings       = loadSettings(controlSS);
  existingSettings.last_run_at = new Date().toISOString();
  saveSettings(controlSS, existingSettings);
  props.setProperty('last_run_at', new Date().toISOString());

  const summary = imported + ' imported, ' + skipped + ' skipped, ' +
                  created + ' created, ' + errors + ' errors.';
  return {
    ok            : true,
    message       : 'Import complete. ' + summary,
    importedFiles : imported,
    skippedFiles  : skipped,
    createdOutputs: created,
    errors        : errors
  };
}

// ============================================================
// CONTROL FILE
// ============================================================

function getOrCreateControlSpreadsheet(projectFolder) {
  const props   = PropertiesService.getScriptProperties();
  const savedId = props.getProperty(PROP_CONTROL_ID);
  let ss = null;

  if (savedId) {
    try { ss = SpreadsheetApp.openById(savedId); } catch (_) {}
  }

  if (!ss) {
    const iter = projectFolder.getFilesByName(CONTROL_FILE_NAME);
    if (iter.hasNext()) {
      const file = iter.next();
      ss = SpreadsheetApp.openById(file.getId());
      props.setProperty(PROP_CONTROL_ID, file.getId());
    }
  }

  if (!ss) {
    ss = SpreadsheetApp.create(CONTROL_FILE_NAME);
    moveFileToFolder(DriveApp.getFileById(ss.getId()), projectFolder);
    ss.getSheets()[0].setName(SHEET.SETTINGS);
    props.setProperty(PROP_CONTROL_ID, ss.getId());
  }

  getOrCreateSheet(ss, SHEET.SETTINGS, SETTINGS_HEADERS);
  getOrCreateSheet(ss, SHEET.REGISTRY, REGISTRY_HEADERS);
  getOrCreateSheet(ss, SHEET.LOG,      LOG_HEADERS);
  getOrCreateSheet(ss, SHEET.ERRORS,   ERROR_HEADERS);

  return ss;
}

function getOrCreateSheet(ss, sheetName, headers) {
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  } else if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function moveFileToFolder(file, targetFolder) {
  targetFolder.addFile(file);
  const parents = file.getParents();
  while (parents.hasNext()) {
    const parent = parents.next();
    if (parent.getId() !== targetFolder.getId()) {
      parent.removeFile(file);
    }
  }
}

// ============================================================
// SETTINGS
// ============================================================

function loadSettings(controlSS) {
  const sheet = controlSS.getSheetByName(SHEET.SETTINGS);
  if (!sheet || sheet.getLastRow() <= 1) return {};

  const data = sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues();
  return data.reduce(function (acc, row) {
    if (row[0]) acc[row[0]] = row[1];
    return acc;
  }, {});
}

function saveSettings(controlSS, settings) {
  const sheet = getOrCreateSheet(controlSS, SHEET.SETTINGS, SETTINGS_HEADERS);
  const now   = new Date();
  const rows  = Object.keys(settings).map(function (key) {
    return [key, settings[key], now];
  });

  if (sheet.getLastRow() > 1) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, SETTINGS_HEADERS.length).clearContent();
  }
  if (rows.length > 0) {
    sheet.getRange(2, 1, rows.length, SETTINGS_HEADERS.length).setValues(rows);
  }
}

// ============================================================
// REGISTRY & LOG
// ============================================================

function loadOutputRegistry(controlSS) {
  const sheet = controlSS.getSheetByName(SHEET.REGISTRY);
  if (!sheet || sheet.getLastRow() <= 1) return {};

  const data = sheet.getRange(2, 1, sheet.getLastRow() - 1, REGISTRY_HEADERS.length).getValues();
  return data.reduce(function (acc, row) {
    if (row[0]) {
      acc[row[0]] = {
        outputFileName: row[1],
        spreadsheetId : row[2],
        spreadsheetUrl: row[3],
        tabName       : row[4]
      };
    }
    return acc;
  }, {});
}

function loadImportLog(controlSS) {
  const sheet = controlSS.getSheetByName(SHEET.LOG);
  if (!sheet || sheet.getLastRow() <= 1) return new Set();

  const data = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues();
  return new Set(
    data.map(function (row) { return row[0]; }).filter(Boolean)
  );
}

function getOrCreateOutputSpreadsheet(projectFolder, sourceFileName, registry, controlSS) {
  if (registry[sourceFileName]) {
    try {
      SpreadsheetApp.openById(registry[sourceFileName].spreadsheetId);
      return { outputInfo: registry[sourceFileName], isNew: false };
    } catch (_) {
      // File was deleted — recreate it
    }
  }

  const outputFileName = OUTPUT_PREFIX + sourceFileName;
  const newSS          = SpreadsheetApp.create(outputFileName);
  moveFileToFolder(DriveApp.getFileById(newSS.getId()), projectFolder);
  newSS.getSheets()[0].setName(OUTPUT_TAB_NAME);

  const outputInfo = {
    outputFileName: outputFileName,
    spreadsheetId : newSS.getId(),
    spreadsheetUrl: newSS.getUrl(),
    tabName       : OUTPUT_TAB_NAME
  };

  registry[sourceFileName] = outputInfo;

  const registrySheet = getOrCreateSheet(controlSS, SHEET.REGISTRY, REGISTRY_HEADERS);
  registrySheet.appendRow([
    sourceFileName,
    outputFileName,
    newSS.getId(),
    newSS.getUrl(),
    OUTPUT_TAB_NAME,
    new Date(),
    new Date()
  ]);

  return { outputInfo: outputInfo, isNew: true };
}

function logImport(controlSS, entry) {
  const sheet = getOrCreateSheet(controlSS, SHEET.LOG, LOG_HEADERS);
  sheet.appendRow([
    entry.sourceFileId,
    entry.sourceFileName,
    entry.sourceFileUrl,
    entry.sourceCreatedAt,
    entry.sourceCreatedDate,
    entry.timestampFolderId,
    entry.timestampFolderName,
    entry.outputFileName,
    entry.outputSpreadsheetId,
    entry.outputTabName,
    entry.importedAt,
    entry.rowCount,
    entry.status,
    entry.message
  ]);
}

function logError(controlSS, entry) {
  const sheet = getOrCreateSheet(controlSS, SHEET.ERRORS, ERROR_HEADERS);
  sheet.appendRow([
    entry.errorAt,
    entry.stage,
    entry.sourceFileId,
    entry.sourceFileName,
    entry.timestampFolderId,
    entry.timestampFolderName,
    entry.message,
    entry.stack
  ]);
}

// ============================================================
// FOLDERS & FILES
// ============================================================

function findTimestampFolders(projectFolder) {
  const folders = [];
  const iter    = projectFolder.getFolders();
  while (iter.hasNext()) {
    folders.push(iter.next());
  }
  return folders;
}

function findSourceSpreadsheets(folder) {
  const files = [];
  const iter  = folder.getFilesByType(MIME_SPREADSHEET);
  while (iter.hasNext()) {
    files.push(iter.next());
  }
  return files;
}

// ============================================================
// FILE IMPORT
// ============================================================

function importSourceFile(sourceFile, outputInfo, crawlDate, crawlDatetime) {
  const sourceSS  = SpreadsheetApp.openById(sourceFile.getId());
  const srcSheet  = sourceSS.getSheets()[0];
  const lastRow   = srcSheet.getLastRow();
  const lastCol   = srcSheet.getLastColumn();

  if (lastRow === 0 || lastCol === 0) {
    return { status: 'empty', rowCount: 0 };
  }

  const srcData = srcSheet.getRange(1, 1, lastRow, lastCol).getValues();
  if (srcData.length <= 1) {
    return { status: 'no_data_rows', rowCount: 0 };
  }

  const headerRow    = srcData[0];
  const dataRows     = srcData.slice(1);
  const rowsWithDate = dataRows.map(function (row) {
    return [crawlDate, crawlDatetime].concat(row);
  });

  const outputSS     = SpreadsheetApp.openById(outputInfo.spreadsheetId);
  const outputSheet  = outputSS.getSheetByName(OUTPUT_TAB_NAME);
  const existingRows = outputSheet.getLastRow();
  const colCount     = rowsWithDate[0].length;

  if (existingRows === 0) {
    const fullHeader = ['crawl_date', 'crawl_datetime'].concat(headerRow);
    const allRows    = [fullHeader].concat(rowsWithDate);
    outputSheet.getRange(1, 1, allRows.length, colCount).setValues(allRows);
  } else {
    outputSheet.getRange(existingRows + 1, 1, rowsWithDate.length, colCount).setValues(rowsWithDate);
  }

  return { status: 'imported', rowCount: dataRows.length };
}

// ============================================================
// TRIGGERS
// ============================================================

function createOrUpdateTrigger(frequency) {
  const builder = ScriptApp.newTrigger(TRIGGER_FUNCTION).timeBased();
  if (frequency === 'daily') {
    builder.everyDays(1).atHour(3).create();
  } else if (frequency === 'weekly') {
    builder.everyWeeks(1).onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(3).create();
  }
}

function deleteExistingImportTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() === TRIGGER_FUNCTION) {
      ScriptApp.deleteTrigger(trigger);
    }
  });
}

// ============================================================
// UTILITIES
// ============================================================

function extractFolderIdFromUrl(url) {
  const match = url.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  return match ? match[1] : null;
}

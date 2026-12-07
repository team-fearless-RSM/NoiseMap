/**
 * NoiseMap rolling observation archive.
 *
 * Keeps the newest 500 observation documents in Firestore.
 * Older documents are appended to monthly CSV files in Google Drive.
 *
 * Safety order: read -> export -> read back and verify -> delete.
 * If export/verification fails, Firestore documents are not deleted.
 *
 * This module targets the active Firebase project: noisemap-a8609.
 */

const NM_ARCHIVE_PROJECT_ID = "noisemap-a8609";
const NM_ARCHIVE_KEEP_COUNT = 500;
const NM_ARCHIVE_BATCH_SIZE = 500;
const NM_ARCHIVE_FOLDER_NAME = "NoiseMap Observation Archives";
const NM_ARCHIVE_FOLDER_PROPERTY = "NM_ARCHIVE_DRIVE_FOLDER_ID";
const NM_ARCHIVE_TRIGGER_HANDLER = "archiveNoiseMapObservations";

function nmArchiveDocumentsUrl() {
  return "https://firestore.googleapis.com/v1/projects/" +
    NM_ARCHIVE_PROJECT_ID +
    "/databases/(default)/documents";
}

function nmArchiveFetch(url, method, payload) {
  const options = {
    method: method,
    headers: {
      Authorization: "Bearer " + ScriptApp.getOAuthToken()
    },
    muteHttpExceptions: true
  };

  if (payload !== undefined) {
    options.contentType = "application/json";
    options.payload = JSON.stringify(payload);
  }

  const response = UrlFetchApp.fetch(url, options);
  const status = response.getResponseCode();
  const body = response.getContentText();

  if (status < 200 || status >= 300) {
    throw new Error(
      "NoiseMap archive Firestore HTTP " + status + ": " + body
    );
  }

  return body ? JSON.parse(body) : {};
}

/**
 * Count aggregation is much cheaper than downloading every observation.
 * The archive job only downloads documents when the collection exceeds 500.
 */
function nmArchiveGetObservationCount() {
  const response = nmArchiveFetch(
    nmArchiveDocumentsUrl() + ":runAggregationQuery",
    "post",
    {
      structuredAggregationQuery: {
        structuredQuery: {
          from: [{ collectionId: "observations" }]
        },
        aggregations: [
          { count: {}, alias: "total" }
        ]
      }
    }
  );

  const first = Array.isArray(response) ? response[0] : null;
  const value = first &&
    first.result &&
    first.result.aggregateFields &&
    first.result.aggregateFields.total;

  const count = value ? Number(value.integerValue || value.doubleValue) : NaN;
  if (!Number.isFinite(count)) {
    throw new Error(
      "Could not read the Firestore observation count: " +
      JSON.stringify(response)
    );
  }

  return count;
}

/**
 * Fetch the oldest timestamped observations. Documents without a timestamp
 * cause a count mismatch and stop the archive safely rather than being lost.
 */
function nmArchiveGetOldestObservations(limit) {
  const response = nmArchiveFetch(
    nmArchiveDocumentsUrl() + ":runQuery",
    "post",
    {
      structuredQuery: {
        from: [{ collectionId: "observations" }],
        orderBy: [
          {
            field: { fieldPath: "timestamp" },
            direction: "ASCENDING"
          }
        ],
        limit: limit
      }
    }
  );

  return (Array.isArray(response) ? response : [])
    .filter(function(item) {
      return item && item.document && item.document.name;
    })
    .map(function(item) {
      const document = item.document;
      const parts = document.name.split("/");
      return {
        id: parts[parts.length - 1],
        fields: document.fields || {},
        name: document.name
      };
    });
}

function nmArchiveValue(fields, key) {
  const value = fields && fields[key];
  if (!value) return "";

  if (value.stringValue !== undefined) return value.stringValue;
  if (value.integerValue !== undefined) return value.integerValue;
  if (value.doubleValue !== undefined) return value.doubleValue;
  if (value.booleanValue !== undefined) return value.booleanValue;
  if (value.timestampValue !== undefined) return value.timestampValue;
  if (value.referenceValue !== undefined) return value.referenceValue;
  if (value.geoPointValue !== undefined) return JSON.stringify(value.geoPointValue);
  if (value.arrayValue !== undefined || value.mapValue !== undefined) {
    return JSON.stringify(value);
  }

  return "";
}

function nmArchiveCsvCell(value) {
  const text = value === null || value === undefined ? "" : String(value);
  return '"' + text.replace(/"/g, '""') + '"';
}

function nmArchiveCsvHeader() {
  return [
    "documentId",
    "timestamp",
    "deviceId",
    "locationId",
    "rawValue",
    "rawAdc",
    "measurementType",
    "unit",
    "source",
    "isSimulated",
    "firmwareVersion",
    "archivedAt",
    "firestoreFieldsJson"
  ].join(",");
}

function nmArchiveCsvRow(document, archivedAt) {
  const fields = document.fields || {};
  const timestamp = nmArchiveValue(fields, "timestamp");

  if (!timestamp || isNaN(new Date(timestamp).getTime())) {
    throw new Error(
      "Observation " + document.id +
      " has no valid timestamp. Nothing will be deleted."
    );
  }

  const values = [
    document.id,
    timestamp,
    nmArchiveValue(fields, "deviceId"),
    nmArchiveValue(fields, "locationId"),
    nmArchiveValue(fields, "rawValue"),
    nmArchiveValue(fields, "rawAdc"),
    nmArchiveValue(fields, "measurementType"),
    nmArchiveValue(fields, "unit"),
    nmArchiveValue(fields, "source"),
    nmArchiveValue(fields, "isSimulated"),
    nmArchiveValue(fields, "firmwareVersion"),
    archivedAt,
    JSON.stringify(fields)
  ];

  return values.map(nmArchiveCsvCell).join(",");
}

function nmArchiveGetDriveFolder() {
  const properties = PropertiesService.getScriptProperties();
  const savedId = properties.getProperty(NM_ARCHIVE_FOLDER_PROPERTY);

  if (savedId) {
    try {
      return DriveApp.getFolderById(savedId);
    } catch (error) {
      Logger.log("Saved archive folder ID is unavailable; creating a new folder.");
    }
  }

  const folders = DriveApp.getFoldersByName(NM_ARCHIVE_FOLDER_NAME);
  const folder = folders.hasNext()
    ? folders.next()
    : DriveApp.createFolder(NM_ARCHIVE_FOLDER_NAME);

  properties.setProperty(NM_ARCHIVE_FOLDER_PROPERTY, folder.getId());
  return folder;
}

function nmArchiveGetOrCreateMonthlyFile(folder, monthKey) {
  const fileName = "NoiseMap_Observations_" + monthKey + ".csv";
  const files = folder.getFilesByName(fileName);

  if (files.hasNext()) {
    return files.next();
  }

  return folder.createFile(
    fileName,
    nmArchiveCsvHeader() + "\n",
    MimeType.CSV
  );
}

/**
 * Append records by month, skip document IDs already present (safe on retries),
 * and read the file back to verify every document ID before deletion.
 */
function nmArchiveExportAndVerify(documents) {
  const folder = nmArchiveGetDriveFolder();
  const archivedAt = new Date().toISOString();
  const grouped = {};

  documents.forEach(function(document) {
    const timestamp = nmArchiveValue(document.fields, "timestamp");
    if (!timestamp || isNaN(new Date(timestamp).getTime())) {
      throw new Error(
        "Observation " + document.id +
        " has no valid timestamp. Nothing will be deleted."
      );
    }

    const monthKey = timestamp.slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(monthKey)) {
      throw new Error(
        "Observation " + document.id +
        " has an unsupported timestamp format. Nothing will be deleted."
      );
    }

    if (!grouped[monthKey]) grouped[monthKey] = [];
    grouped[monthKey].push(document);
  });

  const verifiedIds = {};

  Object.keys(grouped).forEach(function(monthKey) {
    const file = nmArchiveGetOrCreateMonthlyFile(folder, monthKey);
    const existingText = file.getBlob().getDataAsString("UTF-8");
    const lines = existingText.split(/\r?\n/);
    const knownIds = {};

    lines.slice(1).forEach(function(line) {
      if (!line) return;
      const firstComma = line.indexOf(",");
      if (firstComma > 0) {
        knownIds[line.slice(0, firstComma).replace(/^"/, "").replace(/"$/, "")] = true;
      }
    });

    const newRows = [];
    grouped[monthKey].forEach(function(document) {
      if (!knownIds[document.id]) {
        newRows.push(nmArchiveCsvRow(document, archivedAt));
      }
    });

    if (newRows.length) {
      const separator = existingText && !existingText.endsWith("\n") ? "\n" : "";
      file.setContent(existingText + separator + newRows.join("\n") + "\n");
    }

    const readBack = file.getBlob().getDataAsString("UTF-8");
    const readBackLines = readBack.split(/\r?\n/);
    const readBackIds = {};

    readBackLines.slice(1).forEach(function(line) {
      if (!line) return;
      const firstComma = line.indexOf(",");
      if (firstComma > 0) {
        readBackIds[line.slice(0, firstComma).replace(/^"/, "").replace(/"$/, "")] = true;
      }
    });

    grouped[monthKey].forEach(function(document) {
      if (!readBackIds[document.id]) {
        throw new Error(
          "CSV verification failed for observation " + document.id +
          ". Firestore records have not been deleted."
        );
      }
      verifiedIds[document.id] = true;
    });
  });

  if (Object.keys(verifiedIds).length !== documents.length) {
    throw new Error(
      "Archive verification count mismatch. Firestore records have not been deleted."
    );
  }

  return verifiedIds;
}

/**
 * Delete a verified batch atomically after its CSV archive is confirmed.
 */
function nmArchiveDeleteVerifiedDocuments(documents) {
  const writes = documents.map(function(document) {
    return { delete: document.name };
  });

  const response = nmArchiveFetch(
    nmArchiveDocumentsUrl() + ":commit",
    "post",
    { writes: writes }
  );

  if (!response.writeResults ||
      response.writeResults.length !== documents.length) {
    throw new Error(
      "Firestore delete confirmation count mismatch: " +
      JSON.stringify(response)
    );
  }

  return response.writeResults.length;
}

/**
 * Scheduled entry point. Processes up to 500 old records per run, leaving
 * at least the newest 500 observations in Firestore.
 */
function archiveNoiseMapObservations() {
  const lock = LockService.getScriptLock();

  if (!lock.tryLock(10000)) {
    Logger.log("Another NoiseMap archive run is active; skipping this run.");
    return;
  }

  try {
    const total = nmArchiveGetObservationCount();
    Logger.log("Current Firestore observations: " + total);

    if (total <= NM_ARCHIVE_KEEP_COUNT) {
      Logger.log(
        "No archiving needed. The collection is at or below " +
        NM_ARCHIVE_KEEP_COUNT + " records."
      );
      return;
    }

    const archiveCount = Math.min(
      total - NM_ARCHIVE_KEEP_COUNT,
      NM_ARCHIVE_BATCH_SIZE
    );

    const documents = nmArchiveGetOldestObservations(archiveCount);

    if (documents.length !== archiveCount) {
      throw new Error(
        "Expected " + archiveCount + " timestamped observations but found " +
        documents.length + ". No records were deleted. Check for documents " +
        "without a timestamp field."
      );
    }

    nmArchiveExportAndVerify(documents);
    const deleted = nmArchiveDeleteVerifiedDocuments(documents);

    Logger.log("Archived and verified CSV records: " + documents.length);
    Logger.log("Firestore records deleted after verification: " + deleted);
    Logger.log("Firestore records expected to remain: " + (total - deleted));
    Logger.log("Archive folder: " + NM_ARCHIVE_FOLDER_NAME);
  } finally {
    lock.releaseLock();
  }
}

/**
 * Run once manually to install the hourly archive trigger.
 * Running again replaces the existing trigger for this handler.
 */
function installNoiseMapArchiveTrigger() {
  ScriptApp.getProjectTriggers().forEach(function(trigger) {
    if (trigger.getHandlerFunction() === NM_ARCHIVE_TRIGGER_HANDLER) {
      ScriptApp.deleteTrigger(trigger);
    }
  });

  ScriptApp.newTrigger(NM_ARCHIVE_TRIGGER_HANDLER)
    .timeBased()
    .everyHours(1)
    .create();

  Logger.log("NoiseMap hourly observation archive trigger installed.");
}

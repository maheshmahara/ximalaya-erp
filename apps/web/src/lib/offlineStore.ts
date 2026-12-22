export interface IntakeRecord {
  id?: number;
  localId: string;
  farmerName: string;
  farmerPhone: string;
  plotRef: string;
  // Registered supplier / plot (records from the old form do not have these)
  supplierId?: string;
  supplierCode?: string;
  plotId?: string | null;
  rawVariety?: string;
  defectPct?: number;
  moistureReadings?: number[]; // M1 meter readings (dry cherry, parchment, green bean)
  moisturePct?: number; // their average
  grade?: 'GRADE_A' | 'GRADE_B' | 'GRADE_C' | 'UNGRADED';
  ratePerKg?: number;
  signaturePng?: string | null;
  // How it was settled at the field (LATER = owed, paid from the Farmer payments page)
  paymentMethod?: 'CASH' | 'ESEWA' | 'KHALTI' | 'BANK' | 'LATER';
  paymentRef?: string;
  advanceDeduction?: number;
  handOverRs?: number;
  // Who gets the sacks to us: our operator or the farmer to the collection point, or the farmer by public vehicle to the store
  deliveryMode?: 'OPERATOR_PICKUP' | 'FARMER_TO_POINT' | 'FARMER_TO_STORE';
  sacks?: number;
  transport?: { carrier?: string; vehicleNo?: string; driverPhone?: string; expectedAt?: string };
  consignmentCode?: string;
  // Filled in by the server after a successful upload
  lotCode?: string;
  serverGrade?: string;
  serverPayoutRs?: number;
  harvestTimestamp: string;
  intakeTimestamp: string;
  grossWeightKg: number;
  tareWeightKg: number;
  netWeightKg: number;
  brix: number;
  floatersPct: number;
  baseRatePerKg: number;
  premiumPerKg: number;
  totalPayoutRs: number;
  syncStatus: 'PENDING' | 'SYNCED' | 'FAILED';
  syncedAt?: string;
  errorMessage?: string;
}

const DB_NAME = 'XimalayaIntakeDB';
const DB_VERSION = 1;
const STORE_NAME = 'cherry_intakes';

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'localId' });
        store.createIndex('syncStatus', 'syncStatus', { unique: false });
        store.createIndex('intakeTimestamp', 'intakeTimestamp', { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveOfflineIntake(record: IntakeRecord): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getPendingIntakes(): Promise<IntakeRecord[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const index = store.index('syncStatus');
    const request = index.getAll('PENDING');

    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}

export async function getAllLocalIntakes(): Promise<IntakeRecord[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const request = store.getAll();

    request.onsuccess = () => {
      const records = (request.result || []) as IntakeRecord[];
      records.sort((a, b) => new Date(b.intakeTimestamp).getTime() - new Date(a.intakeTimestamp).getTime());
      resolve(records);
    };
    request.onerror = () => reject(request.error);
  });
}

async function updateIntake(localId: string, patch: Partial<IntakeRecord>): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const getReq = store.get(localId);
    getReq.onsuccess = () => {
      const item = getReq.result;
      if (item) store.put({ ...item, ...patch });
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function markIntakeUploaded(
  localId: string,
  server: { lotCode: string; grade: string; payoutRs: number }
): Promise<void> {
  return updateIntake(localId, {
    syncStatus: 'SYNCED',
    syncedAt: new Date().toISOString(),
    lotCode: server.lotCode,
    serverGrade: server.grade,
    serverPayoutRs: server.payoutRs,
    errorMessage: undefined,
  });
}

export function markIntakeFailed(localId: string, message: string): Promise<void> {
  return updateIntake(localId, { syncStatus: 'FAILED', errorMessage: message });
}

export function markIntakeForRetry(localId: string): Promise<void> {
  return updateIntake(localId, { syncStatus: 'PENDING', errorMessage: undefined });
}

export async function markIntakeSynced(localId: string): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const getReq = store.get(localId);

    getReq.onsuccess = () => {
      const item = getReq.result;
      if (item) {
        item.syncStatus = 'SYNCED';
        item.syncedAt = new Date().toISOString();
        store.put(item);
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

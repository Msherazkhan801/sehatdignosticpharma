import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  getDocsFromCache,
  getDoc,
  getDocFromCache,
  increment,
  orderBy,
  query,
  setDoc,
  updateDoc,
  type DocumentReference,
  type DocumentSnapshot,
  type Query,
  type QuerySnapshot,
} from "firebase/firestore";
import { getFirebaseDb, isFirebaseConfigured } from "./firebase";
import { trackWrite } from "./syncStatus";
import type { CartItem, Medicine, Sale } from "./medicineTypes";

// ─── Offline helpers ────────────────────────────────────────────────────────
//
// Firestore applies every write to its local (IndexedDB) cache immediately,
// but the promise it returns only settles once the *server* confirms. Offline,
// that never happens until the connection is back, so awaiting it would freeze
// the UI. `commit` waits for the server only while we're online, and even then
// gives up waiting after a few seconds: the change is already saved locally and
// will sync on its own.

const SERVER_WAIT_MS = 5000;

function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

async function commit(write: Promise<unknown>): Promise<void> {
  const tracked = trackWrite(write);
  if (isOffline()) return;
  await Promise.race([
    tracked,
    new Promise((resolve) => setTimeout(resolve, SERVER_WAIT_MS)),
  ]);
}

async function readDocs<T>(q: Query<T>): Promise<QuerySnapshot<T>> {
  return isOffline() ? getDocsFromCache(q) : getDocs(q);
}

async function readDoc<T>(ref: DocumentReference<T>): Promise<DocumentSnapshot<T>> {
  if (!isOffline()) return getDoc(ref);
  try {
    return await getDocFromCache(ref);
  } catch {
    throw new Error("This record isn't saved on this device yet. Connect to the internet and try again.");
  }
}

const COLLECTION_NAME = "medicines";
const SALES_COLLECTION = "sales";

export async function listMedicines(): Promise<Medicine[]> {
  if (!isFirebaseConfigured) {
    return [];
  }

  const db = getFirebaseDb();
  if (!db) {
    return [];
  }

  const snapshot = await readDocs(query(collection(db, COLLECTION_NAME), orderBy("name")));
  return snapshot.docs.map((item) => {
    const data = item.data() as Omit<Medicine, "id">;
    return {
      id: item.id,
      ...data,
      name: data.name?.toUpperCase() ?? "",
      category: data.category ?? "General",
      batchNo: data.batchNo?.toUpperCase() ?? "N/A",
      quantity: Number(data.quantity) || 0,
      purchasePrice: Number(data.purchasePrice) || 0,
      sellingPrice: Number(data.sellingPrice) || 0,
      buyingDiscount: Number(data.buyingDiscount) || 0,
      supplier: data.supplier ?? "",
      expiryDate: data.expiryDate ?? "",
      barcode: data.barcode ?? "",
    };
  });
}

export async function createMedicine(medicine: Omit<Medicine, "id">): Promise<Medicine> {
  if (!isFirebaseConfigured) {
    throw new Error("Firebase is not configured yet.");
  }

  const db = getFirebaseDb();
  if (!db) {
    throw new Error("Firestore is unavailable.");
  }

  const payload = {
    name: medicine.name,
    category: medicine.category || "General",
    batchNo: medicine.batchNo || "N/A",
    quantity: Number(medicine.quantity) || 0,
    purchasePrice: Number(medicine.purchasePrice) || 0,
    sellingPrice: Number(medicine.sellingPrice) || 0,
    buyingDiscount: Number(medicine.buyingDiscount) || 0,
    supplier: medicine.supplier || "",
    expiryDate: medicine.expiryDate || "",
    barcode: medicine.barcode || "",
  };

  const docRef = doc(collection(db, COLLECTION_NAME));
  await commit(setDoc(docRef, payload));
  return { id: docRef.id, ...payload };
}

export async function updateMedicine(medicine: Medicine): Promise<Medicine> {
  if (!isFirebaseConfigured) {
    throw new Error("Firebase is not configured yet.");
  }

  const db = getFirebaseDb();
  if (!db) {
    throw new Error("Firestore is unavailable.");
  }

  const target = doc(db, COLLECTION_NAME, medicine.id);
  const payload = {
    name: medicine.name,
    category: medicine.category || "General",
    batchNo: medicine.batchNo || "N/A",
    quantity: Number(medicine.quantity) || 0,
    purchasePrice: Number(medicine.purchasePrice) || 0,
    sellingPrice: Number(medicine.sellingPrice) || 0,
    buyingDiscount: Number(medicine.buyingDiscount) || 0,
    supplier: medicine.supplier || "",
    expiryDate: medicine.expiryDate || "",
    barcode: medicine.barcode || "",
  };
  await commit(updateDoc(target, payload));

  return { id: medicine.id, ...payload };
}

export async function deleteMedicine(id: string): Promise<void> {
  if (!isFirebaseConfigured) {
    throw new Error("Firebase is not configured yet.");
  }

  const db = getFirebaseDb();
  if (!db) {
    throw new Error("Firestore is unavailable.");
  }

  await commit(deleteDoc(doc(db, COLLECTION_NAME, id)));
}

// ─── Sales ──────────────────────────────────────────────-────────────────────

export async function recordSale(
  sale: Omit<Sale, "id">
): Promise<Sale> {
  if (!isFirebaseConfigured) {
    throw new Error("Firebase is not configured yet.");
  }

  const db = getFirebaseDb();
  if (!db) {
    throw new Error("Firestore is unavailable.");
  }

  // 1. Deduct quantity from medicine inventory
  const medicineRef = doc(db, COLLECTION_NAME, sale.medicineId);
  const medSnapshot = await readDoc(medicineRef);

  if (!medSnapshot.exists()) {
    throw new Error("Medicine not found.");
  }

  const medData = medSnapshot.data() as Omit<Medicine, "id">;
  const currentQty = medData.quantity;

  if (currentQty < sale.quantitySold) {
    throw new Error(
      `Insufficient stock. Available: ${currentQty}, Requested: ${sale.quantitySold}`
    );
  }

  // increment() merges correctly even if another device sold the same item
  // while one of them was offline.
  await commit(updateDoc(medicineRef, { quantity: increment(-sale.quantitySold) }));

  // 2. Record the sale
  const saleData = {
    medicineId: sale.medicineId,
    medicineName: sale.medicineName,
    batchNo: sale.batchNo,
    quantitySold: sale.quantitySold,
    unitPrice: sale.unitPrice,
    totalPrice: sale.totalPrice,
    date: sale.date,
    customerName: sale.customerName,
    returnedQuantity: sale.returnedQuantity || 0,
  };

  const saleRef = doc(collection(db, SALES_COLLECTION));
  await commit(setDoc(saleRef, saleData));
  return { id: saleRef.id, ...saleData };
}

export async function listSales(): Promise<Sale[]> {
  if (!isFirebaseConfigured) {
    return [];
  }

  const db = getFirebaseDb();
  if (!db) {
    return [];
  }

  const snapshot = await readDocs(
    query(collection(db, SALES_COLLECTION), orderBy("date", "desc"))
  );
  return snapshot.docs.map((item) => ({
    id: item.id,
    ...(item.data() as Omit<Sale, "id">),
  }));
}

export async function deleteSale(saleId: string): Promise<void> {
  if (!isFirebaseConfigured) {
    throw new Error("Firebase is not configured yet.");
  }

  const db = getFirebaseDb();
  if (!db) {
    throw new Error("Firestore is unavailable.");
  }

  await commit(deleteDoc(doc(db, SALES_COLLECTION, saleId)));
}

export async function clearSales(): Promise<void> {
  if (!isFirebaseConfigured) {
    throw new Error("Firebase is not configured yet.");
  }

  const db = getFirebaseDb();
  if (!db) {
    throw new Error("Firestore is unavailable.");
  }

  const snapshot = await readDocs(query(collection(db, SALES_COLLECTION)));
  const deleteOps = snapshot.docs.map((item) => deleteDoc(doc(db, SALES_COLLECTION, item.id)));
  await commit(Promise.all(deleteOps));
}

export async function processReturn(
  saleId: string,
  returnQuantity: number,
  medicineId?: string // Required for multi-item sales: specify which item to return
): Promise<void> {
  if (!isFirebaseConfigured) {
    throw new Error("Firebase is not configured yet.");
  }

  const db = getFirebaseDb();
  if (!db) {
    throw new Error("Firestore is unavailable.");
  }

  // 1. Get the sale record
  const saleRef = doc(db, SALES_COLLECTION, saleId);
  const saleSnap = await readDoc(saleRef);

  if (!saleSnap.exists()) {
    throw new Error("Sale record not found.");
  }

  const saleData = saleSnap.data() as Omit<Sale, "id">;
  const items = saleData.items;

  // Determine which medicine to return stock to
  let targetMedicineId: string;
  let alreadyReturned: number;
  let maxReturnable: number;

  if (items && items.length > 0) {
    // Bulk sale (single or multi item): find the specific item to return
    let itemIndex: number;
    if (medicineId) {
      itemIndex = items.findIndex((item) => item.medicineId === medicineId);
      if (itemIndex === -1) {
        throw new Error(`Item with medicine ID "${medicineId}" not found in this sale.`);
      }
    } else if (items.length === 1) {
      // Single-item bulk sale: auto-resolve the only item
      itemIndex = 0;
    } else {
      throw new Error("Please select an item to return.");
    }

    const item = items[itemIndex];
    const itemReturned = item.returnedQuantity || 0;
    maxReturnable = item.quantity - itemReturned;
    alreadyReturned = itemReturned;
    targetMedicineId = item.medicineId;

    if (returnQuantity > maxReturnable) {
      throw new Error(
        `Cannot return more than ${maxReturnable} of "${item.medicineName}". Already returned: ${itemReturned}`
      );
    }

    // Update the item's returned quantity in the items array
    items[itemIndex] = {
      ...item,
      returnedQuantity: itemReturned + returnQuantity,
    };
  } else {
    // Single-item sale: use top-level fields
    targetMedicineId = saleData.medicineId;
    alreadyReturned = saleData.returnedQuantity || 0;
    maxReturnable = saleData.quantitySold - alreadyReturned;

    if (returnQuantity > maxReturnable) {
      throw new Error(
        `Cannot return more than ${maxReturnable} items. Already returned: ${alreadyReturned}`
      );
    }
  }

  // 2. Add quantity back to the correct medicine inventory
  const medicineRef = doc(db, COLLECTION_NAME, targetMedicineId);
  const medSnap = await readDoc(medicineRef);

  if (!medSnap.exists()) {
    throw new Error("Medicine not found in inventory.");
  }

  await commit(updateDoc(medicineRef, { quantity: increment(returnQuantity) }));

  // 3. Update sale record with returned quantity
  const newReturned = (saleData.returnedQuantity || 0) + returnQuantity;
  const updatePayload: Record<string, unknown> = {
    returnedQuantity: newReturned,
  };

  // If we have items array, persist the per-item returned quantities
  if (items && items.length > 0) {
    updatePayload.items = items;
  }

  await commit(updateDoc(saleRef, updatePayload));
}

// ─── Bulk Sale ──────────────────────────────────────────────────────────────

export async function recordBulkSale(params: {
  customerName: string;
  items: CartItem[];
  discount?: number;
  discountType?: "percent" | "amount";
  discountAmount?: number;
}): Promise<Sale> {
  if (!isFirebaseConfigured) {
    throw new Error("Firebase is not configured yet.");
  }

  const db = getFirebaseDb();
  if (!db) {
    throw new Error("Firestore is unavailable.");
  }

  const { customerName, items, discount, discountType } = params;

  if (items.length === 0) {
    throw new Error("No items in sale.");
  }

  // Normalize every cart item so NO property is ever `undefined`
  const sanitizedItems: CartItem[] = items.map((item) => ({
    medicineId: item.medicineId,
    medicineName: item.medicineName,
    batchNo: item.batchNo || "N/A",
    quantity: Number(item.quantity) || 0,
    unitPrice: Number(item.unitPrice) || 0,
    discount: Number(item.discount) || 0,
    discountType: item.discountType || "percent",
    discountAmount: Number(item.discountAmount) || 0,
    totalPrice: Number(item.totalPrice) || 0,
    returnedQuantity: Number(item.returnedQuantity) || 0,
  }));

  // 1. Check stock for every item before touching anything, so a shortage on
  //    the last line doesn't leave earlier lines already deducted.
  for (const item of sanitizedItems) {
    const medicineRef = doc(db, COLLECTION_NAME, item.medicineId);
    const medSnapshot = await readDoc(medicineRef);

    if (!medSnapshot.exists()) {
      throw new Error(`Medicine "${item.medicineName}" not found in inventory.`);
    }

    const medData = medSnapshot.data() as Omit<Medicine, "id">;
    if (medData.quantity < item.quantity) {
      throw new Error(
        `Insufficient stock for "${item.medicineName}". Available: ${medData.quantity}, Requested: ${item.quantity}`
      );
    }
  }

  // 2. Deduct stock (increment() merges safely with other devices' changes).
  await commit(
    Promise.all(
      sanitizedItems.map((item) =>
        updateDoc(doc(db, COLLECTION_NAME, item.medicineId), {
          quantity: increment(-item.quantity),
        })
      )
    )
  );

  // 2. Compute totals from items (supporting per-item discounts)
  const firstItem = sanitizedItems[0];
  const totalQty = sanitizedItems.reduce((sum, i) => sum + i.quantity, 0);
  const grossSubtotal =
    Math.round(
      sanitizedItems.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0) * 100
    ) / 100;
  const itemsDiscountTotal =
    Math.round(
      sanitizedItems.reduce((sum, i) => sum + (i.discountAmount || 0), 0) * 100
    ) / 100;

  let extraCartDiscount = 0;
  if (discount && discount > 0) {
    const remaining = Math.max(grossSubtotal - itemsDiscountTotal, 0);
    if (discountType === "percent") {
      extraCartDiscount = Math.min(
        remaining * (Math.min(Math.max(discount, 0), 100) / 100),
        remaining
      );
    } else {
      extraCartDiscount = Math.min(discount, remaining);
    }
  }
  extraCartDiscount = Math.round(extraCartDiscount * 100) / 100;

  const totalDiscountAmount =
    Math.round((itemsDiscountTotal + extraCartDiscount) * 100) / 100;
  const totalPrice =
    Math.round(Math.max(grossSubtotal - totalDiscountAmount, 0) * 100) / 100;

  // 3. Build saleData with only defined fields
  const saleData: {
    medicineId: string;
    medicineName: string;
    batchNo: string;
    quantitySold: number;
    unitPrice: number;
    totalPrice: number;
    subtotal: number;
    date: string;
    customerName: string;
    returnedQuantity: number;
    items: CartItem[];
    discount?: number;
    discountType?: "percent" | "amount";
    discountAmount?: number;
  } = {
    medicineId: firstItem.medicineId,
    medicineName: firstItem.medicineName,
    batchNo: firstItem.batchNo || "N/A",
    quantitySold: totalQty,
    unitPrice: firstItem.unitPrice,
    totalPrice,
    subtotal: grossSubtotal,
    date: new Date().toISOString(),
    customerName: customerName?.trim() || "Walk-in Customer",
    returnedQuantity: 0,
    items: sanitizedItems,
  };

  if (discount && discount > 0) {
    saleData.discount = discount;
    if (discountType) {
      saleData.discountType = discountType;
    }
  }
  if (totalDiscountAmount > 0) {
    saleData.discountAmount = totalDiscountAmount;
  }

  const saleRef = doc(collection(db, SALES_COLLECTION));
  await commit(setDoc(saleRef, saleData));
  return { id: saleRef.id, ...saleData };
}

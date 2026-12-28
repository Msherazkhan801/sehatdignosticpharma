"use client";

import React, {
  useState,
  useMemo,
  useEffect,
  useCallback,
  useSyncExternalStore,
} from "react";
import {
  LayoutDashboard,
  Package,
  PlusCircle,
  Search,
  Pencil,
  Trash2,
  AlertTriangle,
  TrendingUp,
  Boxes,
  CircleAlert,
  CalendarClock,
  Sun,
  Moon,
  X,
  WifiOff,
  Cloud,
  CloudUpload,
  MonitorDown,
  Share,
  Database,
  RefreshCw,
  Loader2,
  ShoppingCart,
  Download,
  RotateCcw,
  Receipt,
  User,
  MinusCircle,
  Camera,
  ScanLine,
  Barcode,
  Printer,
} from "lucide-react";
import {
  CameraScannerModal,
  type ScanFeedback,
  playScanBeep,
} from "@/components/CameraScannerModal";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Legend,
} from "recharts";
import {
  listMedicines,
  createMedicine,
  updateMedicine,
  deleteMedicine,
  recordSale,
  listSales,
  processReturn,
  recordBulkSale,
  deleteSale,
  clearSales,
} from "@/lib/medicineService";
import { isFirebaseConfigured } from "@/lib/firebase";
import { useInstallPrompt, useOnline, usePendingWrites } from "@/components/pwa";
import type {
  CartItem,
  Medicine,
  Draft,
  Sale,
  DraftSale,
  BulkDraftSale,
} from "@/lib/medicineTypes";

// ---------------------------------------------------------------------------
// Design tokens
// ---------------------------------------------------------------------------
// Every colour resolves to a CSS variable defined in globals.css, so light and
// dark themes swap in one place.
const palette = {
  ink: "var(--ink)",
  inkSoft: "var(--ink-soft)",
  paper: "var(--bg)",
  paperDim: "var(--surface-2)",
  mint: "var(--rx-soft)",
  mintDeep: "var(--rx)",
  mintDeeper: "var(--rx-ink)",
  amber: "var(--amber)",
  amberSoft: "var(--amber-soft)",
  red: "var(--red)",
  redSoft: "var(--red-soft)",
  line: "var(--line)",
};

const theme = {
  bg: "var(--surface-2)",
  card: "var(--surface)",
  ink: "var(--ink)",
  inkSoft: "var(--ink-soft)",
  line: "var(--line)",
};

const CATEGORIES = [
"Tablet",
  "Capsule",
  "Syrup",
  "Suspension",
  "Powder / Sachet",
  "Injection",
  "IV Fluid / Infusion",
  "Ointment",
  "Cream / Gel",
  "Drops",
  "Inhaler / Respules",
  "Spray",
  "Suppository",
  "Patch",
  "Surgical",
  "Dressings & Bandages",
  "Medical Devices",
  "Vitamins & Supplements",
  "Baby Care",
  "Personal Care",
  "Herbal / OTC",
];
const CUSTOM_CATEGORY = "__custom__";
const LOW_STOCK_THRESHOLD = 4;

type Tone = "mint" | "amber" | "red" | "ink";
type Page = "dashboard" | "inventory" | "add" | "dailySell";

function daysUntil(dateStr?: string): number {
  if (!dateStr || !dateStr.trim()) return 9999;
  const today = new Date();
  const target = new Date(dateStr.includes("T") ? dateStr : `${dateStr}T00:00:00`);
  if (isNaN(target.getTime())) return 9999;
  return Math.round(
    (target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24),
  );
}

function expiryStatus(dateStr?: string): "expired" | "soon" | "fresh" | "none" {
  if (!dateStr || !dateStr.trim()) return "none";
  const d = daysUntil(dateStr);
  if (d < 0) return "expired";
  if (d <= 60) return "soon";
  return "fresh";
}

function emptyDraft(): Draft {
  return {
    id: null,
    name: "",
    category: CATEGORIES[0],
    batchNo: "",
    quantity: "",
    purchasePrice: "",
    sellingPrice: "",
    buyingDiscount: "",
    supplier: "",
    expiryDate: "",
    barcode: "",
  };
}

/** Buying rate after applying the buying discount (%). */
function effectiveCost(purchasePrice: number, buyingDiscount: number): number {
  const discount = Math.min(Math.max(Number(buyingDiscount) || 0, 0), 100);
  return Math.max((Number(purchasePrice) || 0) * (1 - discount / 100), 0);
}

/** Typed sale price rounded to paisa, or null when it is empty or not above 0. */
function parseTypedPrice(value: string): number | null {
  const price = Math.round(Number(value) * 100) / 100;
  return Number.isFinite(price) && price > 0 ? price : null;
}

/** Calculate line item gross, discount amount, and net total price. */
function calculateItemTotals(
  quantity: number,
  unitPrice: number,
  discount: number = 0,
  discountType: "percent" | "amount" = "percent",
) {
  const qty = Math.max(Number(quantity) || 0, 0);
  const price = Math.max(Number(unitPrice) || 0, 0);
  const gross = Math.round(qty * price * 100) / 100;
  const disc = Math.max(Number(discount) || 0, 0);

  let discountAmount = 0;
  if (disc > 0) {
    if (discountType === "percent") {
      const pct = Math.min(Math.max(disc, 0), 100);
      discountAmount = (gross * pct) / 100;
    } else {
      discountAmount = Math.min(disc, gross);
    }
  }
  discountAmount = Math.round(discountAmount * 100) / 100;
  const totalPrice = Math.round(Math.max(gross - discountAmount, 0) * 100) / 100;

  return {
    gross,
    discount: disc > 0 ? disc : 0,
    discountType: disc > 0 ? discountType : "percent",
    discountAmount: discountAmount > 0 ? discountAmount : 0,
    totalPrice,
  };
}

/** Convert "beauty cream" -> "Beauty Cream" for clean custom categories. */
function toTitleCase(str: string): string {
  return str
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function Pill({
  children,
  tone = "mint",
}: {
  children: React.ReactNode;
  tone?: Tone;
}) {
  const tones: Record<Tone, { bg: string; fg: string }> = {
    mint: { bg: palette.mint, fg: palette.mintDeeper },
    amber: { bg: palette.amberSoft, fg: "var(--amber-ink)" },
    red: { bg: palette.redSoft, fg: "var(--red-ink)" },
    ink: { bg: palette.paperDim, fg: palette.ink },
  };
  const t = tones[tone];
  return (
    <span
      className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-semibold"
      style={{ backgroundColor: t.bg, color: t.fg }}
    >
      {children}
    </span>
  );
}

/** The pharmacy's logo on a white tile (the artwork has a white background,
 *  so a tile keeps it clean on the dark sidebar and in dark mode). */
function BrandMark({ size, className = "" }: { size: number; className?: string }) {
  return (
    <div
      className={`anim-pop flex items-center justify-center rounded-xl bg-white flex-shrink-0 ${className}`}
      style={{
        width: size,
        height: size,
        boxShadow: "0 0 0 1px rgb(14 43 47 / 0.08), 0 6px 16px -8px rgb(0 0 0 / 0.5)",
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- plain file so it's precached for offline use */}
      <img
        src="/logo.png"
        alt="Brothers Pharmacy logo"
        width={Math.round(size * 0.58)}
        height={Math.round(size * 0.82)}
        style={{ height: size * 0.82, width: "auto" }}
        draggable={false}
      />
    </div>
  );
}

function LabelCard({
  children,
  className = "",
  style,
}: {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <div className={`card relative p-5 ${className}`} style={style}>
      {children}
    </div>
  );
}

// ─── Number formatting ──────────────────────────────────────────────────────

const formatInt = (n: number) => Math.round(n).toLocaleString("en-US");
const formatRs = (n: number) =>
  `Rs ${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const formatSignedRs = (n: number) => `${n >= 0 ? "+" : "−"}${formatRs(Math.abs(n))}`;

/** Animates a figure from its previous value to the new one. Writes straight
 *  to the DOM so a running count doesn't re-render the whole dashboard. */
function CountUp({ value, format }: { value: number; format: (n: number) => string }) {
  const ref = React.useRef<HTMLSpanElement>(null);
  const shown = React.useRef(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const from = shown.current;
    const to = value;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || from === to) {
      shown.current = to;
      el.textContent = format(to);
      return;
    }
    const start = performance.now();
    const duration = 900;
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min((t - start) / duration, 1);
      const eased = 1 - Math.pow(1 - p, 3);
      shown.current = from + (to - from) * eased;
      el.textContent = format(shown.current);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, format]);

  // Rendered once as 0; the effect takes over the text from there, and React
  // leaves it alone because this rendered string never changes.
  return <span ref={ref}>{format(0)}</span>;
}

/** One reading inside a `.strip`. */
function StatCell({
  icon: Icon,
  label,
  value,
  tone = "ink",
  format = formatInt,
}: {
  icon: React.ComponentType<{ size?: number }>;
  label: string;
  value: number;
  tone?: Tone;
  format?: (n: number) => string;
}) {
  const color =
    tone === "amber"
      ? "var(--amber)"
      : tone === "red"
        ? "var(--red)"
        : tone === "mint"
          ? "var(--rx)"
          : "var(--ink)";
  return (
    <div className="p-4 sm:p-5 min-w-0">
      <div
        className="flex items-center gap-2 text-xs font-medium"
        style={{ color: "var(--ink-soft)" }}
      >
        <Icon size={14} />
        <span className="truncate">{label}</span>
      </div>
      <div
        className="mt-2.5 font-space num text-[26px] sm:text-[30px] leading-none truncate"
        style={{ color }}
      >
        <CountUp value={value} format={format} />
      </div>
    </div>
  );
}

// ─── Theme ──────────────────────────────────────────────────────────────────

function subscribeTheme(cb: () => void) {
  const observer = new MutationObserver(cb);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  return () => observer.disconnect();
}

function useDarkTheme(): [boolean, () => void] {
  const dark = useSyncExternalStore(
    subscribeTheme,
    () => document.documentElement.dataset.theme === "dark",
    () => false,
  );
  const toggle = useCallback(() => {
    const root = document.documentElement;
    const next = root.dataset.theme !== "dark";
    if (next) root.dataset.theme = "dark";
    else delete root.dataset.theme;
    try {
      localStorage.setItem("brx-theme", next ? "dark" : "light");
    } catch {
      /* private mode */
    }
  }, []);
  return [dark, toggle];
}

/** Connection state as one short, honest line for the header. */
function SyncChip({ online, pending }: { online: boolean; pending: number }) {
  const state = !online ? "offline" : pending > 0 ? "syncing" : "synced";
  const label =
    state === "offline"
      ? pending > 0
        ? `Offline · ${pending} to sync`
        : "Offline"
      : state === "syncing"
        ? `Syncing ${pending}`
        : "Synced";
  const dot =
    state === "offline" ? "var(--amber)" : state === "syncing" ? "var(--rx)" : "var(--rx)";
  return (
    <span
      key={state}
      role="status"
      className="anim-banner inline-flex items-center gap-2 h-9 px-3 rounded-full text-xs font-semibold whitespace-nowrap"
      style={{
        backgroundColor: state === "offline" ? "var(--amber-soft)" : "var(--surface)",
        color: state === "offline" ? "var(--amber-ink)" : "var(--ink-soft)",
        border: `1px solid ${state === "offline" ? "transparent" : "var(--line)"}`,
      }}
      title={
        state === "synced"
          ? "All changes are saved to the cloud"
          : "Changes are saved on this device and upload automatically"
      }
    >
      <span
        className={`inline-block w-2 h-2 rounded-full ${state === "synced" ? "" : "pulse-dot"}`}
        style={{ backgroundColor: dot }}
      />
      {state === "offline" ? (
        <WifiOff size={13} className="sm:hidden" />
      ) : state === "syncing" ? (
        <CloudUpload size={13} className="sm:hidden" />
      ) : (
        <Cloud size={13} className="sm:hidden" />
      )}
      <span className="hidden sm:inline">{label}</span>
    </span>
  );
}

export default function OkPharmacyApp(): React.ReactElement {
  const [medicines, setMedicines] = useState<Medicine[]>([]);
  const [page, setPage] = useState<Page>("dashboard");
  const [dark, toggleDark] = useDarkTheme();
  const online = useOnline();
  const pendingWrites = usePendingWrites();
  const { canInstall, showIOSHint, install } = useInstallPrompt();
  const [iosHintDismissed, setIosHintDismissed] = useState<boolean>(false);
  const [search, setSearch] = useState<string>("");
  const [categoryFilter, setCategoryFilter] = useState<string>("All");
  const [draft, setDraft] = useState<Draft>(emptyDraft());
  const [customCategory, setCustomCategory] = useState<string>("");
  const [formError, setFormError] = useState<string>("");
  const [successMessage, setSuccessMessage] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string>("");

  // Daily Sell state
  const [sales, setSales] = useState<Sale[]>([]);
  const [sellDraft, setSellDraft] = useState<DraftSale>({
    medicineId: "",
    quantitySold: "",
    customerName: "",
  });
  const [sellError, setSellError] = useState<string>("");
  const [sellSuccess, setSellSuccess] = useState<string>("");
  const [lastSale, setLastSale] = useState<Sale | null>(null);
  const [showReceipt, setShowReceipt] = useState<boolean>(false);
  // Receipt paper width, remembered per device (one shop may have both printers).
  const [receiptPaper, setReceiptPaper] = useState<PaperSize>(loadPaperSize);
  const [processingSale, setProcessingSale] = useState<boolean>(false);
  const [returningSale, setReturningSale] = useState<string | null>(null);
  const [returningMedicineId, setReturningMedicineId] = useState<string>("");
  const [returnQty, setReturnQty] = useState<string>("1");

  // Delete sale history state
  const [deletingSaleId, setDeletingSaleId] = useState<string | null>(null);
  const [confirmDeleteSaleId, setConfirmDeleteSaleId] = useState<string | null>(
    null,
  );
  const [clearAllConfirm, setClearAllConfirm] = useState<boolean>(false);

  // Delete a medicine (from the dashboard's expiry list or the inventory table)
  const [medicineToDelete, setMedicineToDelete] = useState<Medicine | null>(null);
  const [deletingMedicine, setDeletingMedicine] = useState<boolean>(false);
  const [deleteNotice, setDeleteNotice] = useState<{ text: string; isError: boolean } | null>(null);
  const [saleHistoryError, setSaleHistoryError] = useState<string>("");
  const [saleHistorySuccess, setSaleHistorySuccess] = useState<string>("");

// Cart state for bulk sales
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  const [cartMedicineId, setCartMedicineId] = useState<string>("");
  const [cartQuantity, setCartQuantity] = useState<string>("1");
  // Typed sale price; empty means "use the inventory selling price".
  const [cartPrice, setCartPrice] = useState<string>("");
  const [cartCustomerName, setCartCustomerName] = useState<string>("");
  const [cartError, setCartError] = useState<string>("");
  // Searchable medicine dropdown state for the cart
  const [cartSearch, setCartSearch] = useState<string>("");
  const [cartOpen, setCartOpen] = useState<boolean>(false);
  const cartSearchRef = React.useRef<HTMLDivElement>(null);

  // Customer search for sales history
  const [customerSearch, setCustomerSearch] = useState<string>("");

  // Sales history date range filter
  const todayIso = new Date().toISOString().slice(0, 10);
  // Default the sales range to today so Daily Sell shows today's entries only
  const [saleFromDate, setSaleFromDate] = useState<string>(todayIso);
  const [saleToDate, setSaleToDate] = useState<string>(todayIso);

  // Per-item discount for the item being added to cart
  const [itemDiscount, setItemDiscount] = useState<string>("");
  const [itemDiscountType, setItemDiscountType] = useState<
    "percent" | "amount"
  >("percent");

  // Barcode & QR Scanner state
  const [scannerOpen, setScannerOpen] = useState<boolean>(false);
  const [scannerContext, setScannerContext] = useState<"cart" | "draft">("cart");
  const [continuousScanMode, setContinuousScanMode] = useState<boolean>(true);
  const [scanFeedback, setScanFeedback] = useState<ScanFeedback | null>(null);
  const [quickScanInput, setQuickScanInput] = useState<string>("");

  // Fetch medicines from Firestore on mount
  const fetchMedicines = useCallback(async () => {
    if (!isFirebaseConfigured) {
      return;
    }
    try {
      setError("");
      const data = await listMedicines();
      setMedicines(data);
    } catch (err) {
      console.error("Failed to fetch medicines:", err);
      setError("Could not load medicines from the database.");
    }
  }, []);

  const fetchSales = useCallback(async () => {
    if (!isFirebaseConfigured) return;
    try {
      const data = await listSales();
      setSales(data);
    } catch (err) {
      console.error("Failed to fetch sales:", err);
    }
  }, []);

  // 1. Derive initial loading state directly

  useEffect(() => {
    // If not configured, do nothing (loading is already false)
    if (!isFirebaseConfigured) return;

    let isSubscribed = true;

    const loadData = async () => {
      try {
        setLoading(true);
        await fetchMedicines();
        await fetchSales();
      } catch (err) {
        console.error(err);
      } finally {
        if (isSubscribed) {
          setLoading(false);
        }
      }
    };

    loadData();

    return () => {
      isSubscribed = false;
    };
  }, [fetchMedicines, fetchSales, isFirebaseConfigured]);

  const stats = useMemo(() => {
    const total = medicines.length;
    const low = medicines.filter(
      (m) => m.quantity <= LOW_STOCK_THRESHOLD,
    ).length;
    const expired = medicines.filter(
      (m) => expiryStatus(m.expiryDate) === "expired",
    ).length;
    const categories = new Set(medicines.map((m) => m.category)).size;
    // Buying value of current stock uses the effective (discounted) buying rate.
    const buyingValue = medicines.reduce((sum, m) => {
      const qty = Number(m.quantity);
      const purchase = Number(m.purchasePrice);
      const discount = Number(m.buyingDiscount);

      return sum + qty * effectiveCost(purchase, discount);
    }, 0);

    const sellingValue = medicines.reduce((sum, m) => {
      return sum + Number(m.quantity) * Number(m.sellingPrice);
    }, 0);
    return { total, low, expired, categories, buyingValue, sellingValue };
  }, [medicines]);

  const profitLoss = useMemo(() => {
    let revenue = 0;
    let cost = 0;
    for (const sale of sales) {
      const items = sale.items && sale.items.length > 0 ? sale.items : null;

      if (items) {
        // ── Bulk / multi-item sale ────────────────────────────────────────
        // Check if items have individual discounts or legacy cart discount
        const hasItemDiscounts = items.some(
          (i) => (i.discountAmount || 0) > 0 || (i.discount || 0) > 0,
        );
        const grossSubtotal =
          sale.subtotal && sale.subtotal > 0
            ? sale.subtotal
            : items.reduce(
                (s, i) => s + (i.unitPrice * i.quantity || i.totalPrice || 0),
                0,
              );
        // For legacy sales with cart-level discount and no per-item discount:
        const discountFactor =
          !hasItemDiscounts && (sale.discountAmount || 0) > 0 && grossSubtotal > 0
            ? (sale.totalPrice || 0) / grossSubtotal
            : 1;

        for (const item of items) {
          const med = medicines.find((m) => m.id === item.medicineId);
          if (!med) continue;
          const itemQty = Number(item.quantity) || 0;
          if (itemQty <= 0) continue;
          const itemReturned = Number(item.returnedQuantity) || 0;
          const itemEffectiveQty = Math.max(itemQty - itemReturned, 0);

          // Revenue share = this line's billed amount (item.totalPrice is already after item discount),
          // prorated for returned quantity.
          revenue +=
            (item.totalPrice || 0) *
            discountFactor *
            (itemEffectiveQty / itemQty);
          // Cost of goods sold uses the discounted buying rate per item.
          cost +=
            itemEffectiveQty *
            effectiveCost(med.purchasePrice, med.buyingDiscount);
        }
      } else {
        // ── Single-item sale ──────────────────────────────────────────────
        const med = medicines.find((m) => m.id === sale.medicineId);
        if (!med) continue;
        const effectiveQty = sale.quantitySold - (sale.returnedQuantity || 0);
        const returnedRatio =
          sale.quantitySold > 0 ? effectiveQty / sale.quantitySold : 0;
        // Revenue is the actual billed amount (after customer discount), prorated for returns.
        revenue += (sale.totalPrice || 0) * returnedRatio;
        // Cost of goods sold uses the discounted buying rate (higher earning).
        cost +=
          effectiveQty * effectiveCost(med.purchasePrice, med.buyingDiscount);
      }
    }
    const profit = revenue - cost;
    return { revenue, cost, profit };
  }, [sales, medicines]);

  const allCategoryOptions = useMemo(() => {
    const set = new Set<string>(CATEGORIES);
    medicines.forEach((m) => set.add(m.category));
    return Array.from(set);
  }, [medicines]);

  const stockByCategory = useMemo(() => {
    return allCategoryOptions
      .map((cat) => ({
        category: cat,
        quantity: medicines
          .filter((m) => m.category === cat)
          .reduce((s, m) => s + m.quantity, 0),
      }))
      .filter((c) => c.quantity > 0);
  }, [medicines, allCategoryOptions]);

  const expiryBreakdown = useMemo(() => {
    const fresh = medicines.filter(
      (m) => expiryStatus(m.expiryDate) === "fresh",
    ).length;
    const soon = medicines.filter(
      (m) => expiryStatus(m.expiryDate) === "soon",
    ).length;
    const expired = medicines.filter(
      (m) => expiryStatus(m.expiryDate) === "expired",
    ).length;
    return [
      { name: "Fresh", value: fresh, color: palette.mintDeep },
      { name: "Expiring soon", value: soon, color: palette.amber },
      { name: "Expired", value: expired, color: palette.red },
    ].filter((d) => d.value > 0);
  }, [medicines]);

  const lowStockList = useMemo(
    () =>
      medicines
        .filter((m) => m.quantity <= LOW_STOCK_THRESHOLD)
        .sort((a, b) => a.quantity - b.quantity),
    [medicines],
  );

  const recentMedicines = useMemo(
    () => [...medicines].slice(-10).reverse(),
    [medicines],
  );

  // Medicines that are expired or expiring soon (within 60 days), sorted by
  // nearest expiry date first.
  const expiringMedicines = useMemo(
    () =>
      medicines
        .filter(
          (m) =>
            Boolean(m.expiryDate) &&
            (expiryStatus(m.expiryDate) === "expired" ||
              expiryStatus(m.expiryDate) === "soon"),
        )
        .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate)),
    [medicines],
  );

// Count only sales recorded today (for the Daily Sell header).
  const todaySalesCount = useMemo(() => {
    const todayStr = new Date().toISOString().slice(0, 10);
    return sales.filter(
      (s) => new Date(s.date).toISOString().slice(0, 10) === todayStr,
    ).length;
  }, [sales]);

  // Total sales amount recorded today (for the Daily Sell header).
  const todaySalesAmount = useMemo(() => {
    const todayStr = new Date().toISOString().slice(0, 10);
    return sales
      .filter((s) => new Date(s.date).toISOString().slice(0, 10) === todayStr)
      .reduce((sum, s) => sum + (Number(s.totalPrice) || 0), 0);
  }, [sales]);

  const filteredMedicines = useMemo(() => {
    return medicines.filter((m) => {
      const q = search.trim().toLowerCase();
      const matchesSearch =
        !q ||
        m.name.toLowerCase().includes(q) ||
        m.batchNo.toLowerCase().includes(q) ||
        (m.barcode && m.barcode.toLowerCase().includes(q)) ||
        (m.supplier && m.supplier.toLowerCase().includes(q));
      const matchesCategory =
        categoryFilter === "All" || m.category === categoryFilter;
      return matchesSearch && matchesCategory;
    });
  }, [medicines, search, categoryFilter]);

  // Cart totals (gross subtotal, total item discounts, net grand total)
  const cartSubtotal = useMemo(
    () =>
      Math.round(
        cartItems.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0) * 100,
      ) / 100,
    [cartItems],
  );

  const cartTotalDiscount = useMemo(
    () =>
      Math.round(
        cartItems.reduce((sum, i) => sum + (i.discountAmount || 0), 0) * 100,
      ) / 100,
    [cartItems],
  );

  const cartGrandTotal = useMemo(
    () =>
      Math.round(
        cartItems.reduce((sum, i) => sum + i.totalPrice, 0) * 100,
      ) / 100,
    [cartItems],
  );

  // Medicines filtered by the search query in the cart's medicine dropdown.
  const cartFilteredMedicines = useMemo(() => {
    const q = cartSearch.trim().toLowerCase();
    const list = q
      ? medicines.filter(
          (m) =>
            m.name.toLowerCase().includes(q) ||
            m.batchNo.toLowerCase().includes(q) ||
            (m.barcode && m.barcode.toLowerCase().includes(q)),
        )
      : medicines;
    return [...list].sort((a, b) => a.name.localeCompare(b.name));
  }, [medicines, cartSearch]);

  // Close the cart medicine dropdown when clicking outside of it.
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (
        cartSearchRef.current &&
        !cartSearchRef.current.contains(e.target as Node)
      ) {
        setCartOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  function startEdit(med: Medicine) {
    const isPresetCategory = CATEGORIES.includes(med.category);
    setDraft({
      id: med.id,
      name: med.name,
      category: isPresetCategory ? med.category : CUSTOM_CATEGORY,
      batchNo: med.batchNo || "",
      quantity: med.quantity !== undefined ? String(med.quantity) : "",
      purchasePrice: med.purchasePrice !== undefined ? String(med.purchasePrice) : "",
      sellingPrice: med.sellingPrice !== undefined ? String(med.sellingPrice) : "",
      buyingDiscount: med.buyingDiscount !== undefined ? String(med.buyingDiscount) : "",
      supplier: med.supplier || "",
      expiryDate: med.expiryDate || "",
      barcode: med.barcode || "",
    });
    // If the medicine's category is not one of the presets, treat it as a custom category.
    setCustomCategory(isPresetCategory ? "" : med.category);
    setFormError("");
    setSuccessMessage("");
    setPage("add");
  }

  async function confirmDeleteMedicine() {
    if (!medicineToDelete || !isFirebaseConfigured) return;
    const med = medicineToDelete;
    setDeletingMedicine(true);
    setDeleteNotice(null);
    try {
      await deleteMedicine(med.id);
      setMedicines((prev) => prev.filter((m) => m.id !== med.id));
      setDeleteNotice({ text: `Deleted ${med.name} from inventory.`, isError: false });
      setMedicineToDelete(null);
    } catch (err) {
      console.error("Failed to delete medicine:", err);
      setDeleteNotice({
        text: `Couldn't delete ${med.name}. Check your connection and try again.`,
        isError: true,
      });
      setMedicineToDelete(null);
    } finally {
      setDeletingMedicine(false);
    }
  }

  async function saveDraft(e: React.FormEvent) {
    e.preventDefault();
    if (!draft.name.trim()) {
      setFormError("Medicine name is required.");
      return;
    }
    if (draft.category === CUSTOM_CATEGORY && !customCategory.trim()) {
      setFormError("Please enter a custom category name.");
      return;
    }
    if (!isFirebaseConfigured) {
      setFormError(
        "Firebase is not configured. Please set up your environment variables.",
      );
      return;
    }

    setSaving(true);
    setFormError("");
    setSuccessMessage("");

    const name = draft.name.trim().toUpperCase();
    const batchNo = draft.batchNo.trim() ? draft.batchNo.trim().toUpperCase() : "N/A";
    const quantity = Number(draft.quantity) || 0;
    const purchasePrice = Number(draft.purchasePrice) || 0;
    const sellingPrice = Number(draft.sellingPrice) || 0;
    const buyingDiscount = Number(draft.buyingDiscount) || 0;
    const supplier = draft.supplier.trim();
    const expiryDate = draft.expiryDate.trim();
    const barcode = draft.barcode.trim();
    // Resolve final category (title-case the custom one, e.g. "beauty cream" -> "Beauty Cream")
    const category =
      draft.category === CUSTOM_CATEGORY
        ? (customCategory.trim() ? toTitleCase(customCategory) : "General")
        : (draft.category || "General");

    try {
      if (draft.id) {
        // Update existing
        const payload: Medicine = {
          id: draft.id,
          name,
          category,
          batchNo,
          quantity,
          purchasePrice,
          sellingPrice,
          buyingDiscount,
          supplier,
          expiryDate,
          barcode,
        };
        await updateMedicine(payload);
        setMedicines((prev) =>
          prev.map((m) => (m.id === draft.id ? payload : m)),
        );
        setSuccessMessage(`Updated "${name}" successfully.`);
      } else {
        // Create new — merge if same name + same batch already exists
        const existing = medicines.find(
          (m) =>
            m.name.toLowerCase() === name.toLowerCase() &&
            m.batchNo.toLowerCase() === batchNo.toLowerCase(),
        );

        if (existing) {
          // Merge: add quantity to existing row
          const updated: Medicine = {
            ...existing,
            quantity: existing.quantity + quantity,
            purchasePrice: purchasePrice || existing.purchasePrice,
            sellingPrice: sellingPrice || existing.sellingPrice,
            buyingDiscount: buyingDiscount || existing.buyingDiscount,
            category,
            supplier: supplier || existing.supplier,
            expiryDate: expiryDate || existing.expiryDate,
            barcode: barcode || existing.barcode || "",
          };
          await updateMedicine(updated);
          setMedicines((prev) =>
            prev.map((m) => (m.id === existing.id ? updated : m)),
          );
          setSuccessMessage(
            `Added ${quantity} to existing "${existing.name}" (batch ${existing.batchNo}). Total stock: ${updated.quantity}`,
          );
          setDraft(emptyDraft());
          setFormError("");
          setSaving(false);
          return;
        }

        const newMed = await createMedicine({
          name,
          category,
          batchNo,
          quantity,
          purchasePrice,
          sellingPrice,
          buyingDiscount,
          supplier,
          expiryDate,
          barcode,
        });
        setMedicines((prev) => [...prev, newMed]);
        setSuccessMessage(`"${name}" added to inventory.`);
      }
      setDraft(emptyDraft());
      setFormError("");
      setPage("inventory");
    } catch (err) {
      console.error("Failed to save medicine:", err);
      setFormError("Could not save to the database. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  // ─── Barcode & Scan Handler ───────────────────────────────────

  const handleScanMedicine = useCallback(
    (code: string) => {
      const trimmed = code.trim();
      if (!trimmed) return;

      if (scannerContext === "draft") {
        setDraft((d) => ({ ...d, barcode: trimmed }));
        setScanFeedback({
          text: `Barcode captured: ${trimmed}`,
          isError: false,
        });
        playScanBeep(true);
        setScannerOpen(false);
        return;
      }

      // Scanner for Cart (Daily Sell)
      const q = trimmed.toLowerCase();
      const medicine = medicines.find(
        (m) =>
          (m.barcode && m.barcode.toLowerCase() === q) ||
          (m.batchNo && m.batchNo.toLowerCase() === q) ||
          m.id.toLowerCase() === q ||
          m.name.toLowerCase() === q,
      );

      if (!medicine) {
        playScanBeep(false);
        setScanFeedback({
          text: `No medicine found for barcode "${trimmed}"`,
          isError: true,
        });
        setCartError(`No medicine found matching "${trimmed}"`);
        return;
      }

      if (medicine.quantity <= 0) {
        playScanBeep(false);
        setScanFeedback({
          text: `"${medicine.name}" is OUT OF STOCK (0 available)`,
          isError: true,
        });
        setCartError(`"${medicine.name}" is out of stock.`);
        return;
      }

      // Add to cart state
      setCartItems((prev) => {
        const existingIdx = prev.findIndex((i) => i.medicineId === medicine.id);
        if (existingIdx >= 0) {
          const currentQty = prev[existingIdx].quantity;
          if (currentQty + 1 > medicine.quantity) {
            playScanBeep(false);
            setScanFeedback({
              text: `Stock limit reached for "${medicine.name}" (${medicine.quantity} max)`,
              isError: true,
            });
            setCartError(
              `Cannot add more "${medicine.name}". Total available: ${medicine.quantity}`,
            );
            return prev;
          }

          playScanBeep(true);
          const nextQty = currentQty + 1;
          setScanFeedback({
            text: `Added +1 "${medicine.name}" (Cart: ${nextQty}x)`,
            isError: false,
          });
          setCartError("");
          const updated = [...prev];
          const currentItem = prev[existingIdx];
          const { discountAmount, totalPrice } = calculateItemTotals(
            nextQty,
            currentItem.unitPrice,
            currentItem.discount || 0,
            currentItem.discountType || "percent",
          );
          updated[existingIdx] = {
            ...currentItem,
            quantity: nextQty,
            discountAmount,
            totalPrice,
          };
          return updated;
        } else {
          playScanBeep(true);
          setScanFeedback({
            text: `Added "${medicine.name}" to cart (Rs${medicine.sellingPrice.toFixed(2)})`,
            isError: false,
          });
          setCartError("");
          const { discountAmount, totalPrice } = calculateItemTotals(
            1,
            medicine.sellingPrice,
            0,
            "percent",
          );
          return [
            ...prev,
            {
              medicineId: medicine.id,
              medicineName: medicine.name,
              batchNo: medicine.batchNo,
              quantity: 1,
              unitPrice: medicine.sellingPrice,
              discount: 0,
              discountType: "percent",
              discountAmount,
              totalPrice,
            },
          ];
        }
      });
    },
    [medicines, scannerContext],
  );

  const navItems: {
    key: Page;
    label: string;
    short: string;
    icon: React.ComponentType<{ size?: number }>;
  }[] = [
    { key: "dashboard", label: "Dashboard", short: "Overview", icon: LayoutDashboard },
    { key: "inventory", label: "Inventory", short: "Stock", icon: Package },
    { key: "add", label: "Add Medicine", short: "Add", icon: PlusCircle },
    { key: "dailySell", label: "Daily Sell", short: "Sell", icon: ShoppingCart },
  ];
  const activeNavIndex = Math.max(
    navItems.findIndex((n) => n.key === page),
    0,
  );

  function goTo(key: Page) {
    setPage(key);
    if (key === "add") {
      setDraft(emptyDraft());
      setFormError("");
      setSuccessMessage("");
    }
    window.scrollTo({ top: 0 });
  }

  // ─── Cart Handlers ─────────────────────────────────────────────

  function handleAddToCart() {
    setCartError("");

    if (!cartMedicineId) {
      setCartError("Please select a medicine.");
      return;
    }

    const medicine = medicines.find((m) => m.id === cartMedicineId);
    if (!medicine) {
      setCartError("Selected medicine not found.");
      return;
    }

    const qty = Number(cartQuantity);
    if (!qty || qty <= 0) {
      setCartError("Enter a valid quantity.");
      return;
    }

    if (qty > medicine.quantity) {
      setCartError(`Insufficient stock. Available: ${medicine.quantity}`);
      return;
    }

    const typedPrice = parseTypedPrice(cartPrice);
    if (cartPrice.trim() !== "" && typedPrice === null) {
      setCartError("Enter a valid price, or leave it empty.");
      return;
    }

    const disc = Number(itemDiscount) || 0;
    const discType = itemDiscountType;

    // Check if medicine already in cart
    const existingIndex = cartItems.findIndex(
      (item) => item.medicineId === medicine.id,
    );
    if (existingIndex >= 0) {
      // Update existing item
      const existing = cartItems[existingIndex];
      const newQty = existing.quantity + qty;
      if (newQty > medicine.quantity) {
        setCartError(
          `Total quantity (${newQty}) exceeds stock (${medicine.quantity}).`,
        );
        return;
      }
      const effectiveDisc = disc > 0 ? disc : (existing.discount || 0);
      const effectiveDiscType =
        disc > 0 ? discType : (existing.discountType || "percent");
      const unitPrice = typedPrice ?? existing.unitPrice;
      const { discountAmount, totalPrice } = calculateItemTotals(
        newQty,
        unitPrice,
        effectiveDisc,
        effectiveDiscType,
      );

      const updated = [...cartItems];
      updated[existingIndex] = {
        ...existing,
        quantity: newQty,
        unitPrice,
        discount: effectiveDisc > 0 ? effectiveDisc : undefined,
        discountType: effectiveDisc > 0 ? effectiveDiscType : undefined,
        discountAmount,
        totalPrice,
      };
      setCartItems(updated);
    } else {
      // Add new item with item discount
      const unitPrice = typedPrice ?? medicine.sellingPrice;
      const { discountAmount, totalPrice } = calculateItemTotals(
        qty,
        unitPrice,
        disc,
        discType,
      );
      const newItem: CartItem = {
        medicineId: medicine.id,
        medicineName: medicine.name,
        batchNo: medicine.batchNo,
        quantity: qty,
        unitPrice,
        discount: disc > 0 ? disc : undefined,
        discountType: disc > 0 ? discType : undefined,
        discountAmount,
        totalPrice,
      };
      setCartItems([...cartItems, newItem]);
    }

    setCartMedicineId("");
    setCartQuantity("1");
    setCartPrice("");
    setItemDiscount("");
  }

  /** Set a cart line's price; an empty or invalid value restores the inventory price. */
  function handleUpdateCartItemPrice(medicineId: string, value: string) {
    const med = medicines.find((m) => m.id === medicineId);
    setCartItems((prev) =>
      prev.map((item) => {
        if (item.medicineId !== medicineId) return item;
        const unitPrice =
          parseTypedPrice(value) ?? med?.sellingPrice ?? item.unitPrice;
        const { discountAmount, totalPrice } = calculateItemTotals(
          item.quantity,
          unitPrice,
          item.discount || 0,
          item.discountType || "percent",
        );
        return { ...item, unitPrice, discountAmount, totalPrice };
      }),
    );
  }

  function handleUpdateCartItemDiscount(
    medicineId: string,
    discountVal: number,
    discountType: "percent" | "amount",
  ) {
    setCartItems((prev) =>
      prev.map((item) => {
        if (item.medicineId !== medicineId) return item;
        const disc = Math.max(discountVal || 0, 0);
        const { discountAmount, totalPrice } = calculateItemTotals(
          item.quantity,
          item.unitPrice,
          disc,
          discountType,
        );
        return {
          ...item,
          discount: disc > 0 ? disc : undefined,
          discountType: disc > 0 ? discountType : undefined,
          discountAmount,
          totalPrice,
        };
      }),
    );
  }

  function handleUpdateCartItemQuantity(medicineId: string, newQty: number) {
    if (newQty <= 0) {
      handleRemoveCartItem(medicineId);
      return;
    }
    const med = medicines.find((m) => m.id === medicineId);
    if (med && newQty > med.quantity) {
      setCartError(`Cannot exceed available stock (${med.quantity}).`);
      return;
    }
    setCartError("");
    setCartItems((prev) =>
      prev.map((item) => {
        if (item.medicineId !== medicineId) return item;
        const { discountAmount, totalPrice } = calculateItemTotals(
          newQty,
          item.unitPrice,
          item.discount || 0,
          item.discountType || "percent",
        );
        return {
          ...item,
          quantity: newQty,
          discountAmount,
          totalPrice,
        };
      }),
    );
  }

  function handleRemoveCartItem(medicineId: string) {
    setCartItems((prev) =>
      prev.filter((item) => item.medicineId !== medicineId),
    );
  }

  async function handleBulkSell() {
    setCartError("");
    setSellError("");
    setSellSuccess("");

    if (cartItems.length === 0) {
      setCartError("Add at least one item to the cart.");
      return;
    }

    setProcessingSale(true);
    try {
      const newSale = await recordBulkSale({
        customerName: cartCustomerName || "Walk-in Customer",
        items: cartItems,
      });

      // Update local stock
      setMedicines((prev) =>
        prev.map((m) => {
          const cartItem = cartItems.find((c) => c.medicineId === m.id);
          return cartItem
            ? { ...m, quantity: m.quantity - cartItem.quantity }
            : m;
        }),
      );

      setSales((prev) => [newSale, ...prev]);
      setLastSale(newSale);
      setShowReceipt(true);
      setCartItems([]);
      setCartCustomerName("");
      setItemDiscount("");
      setItemDiscountType("percent");
      setSellSuccess(`Sale completed! ${cartItems.length} item(s) sold.`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Sale failed.";
      setCartError(msg);
    } finally {
      setProcessingSale(false);
    }
  }

  async function handleReturn(saleId: string, medicineId?: string) {
    const rqty = Number(returnQty);
    if (!rqty || rqty <= 0) {
      setSellError("Enter a valid return quantity.");
      return;
    }

    setProcessingSale(true);
    setSellError("");
    try {
      await processReturn(saleId, rqty, medicineId);

      // Find the sale to update local state
      const sale = sales.find((s) => s.id === saleId);
      if (sale) {
        const isBulk = sale.items && sale.items.length > 0;
        // For a 1-item bulk sale, auto-resolve the only item so its
        // per-item returnedQuantity is updated too (keeps dashboard totals correct).
        const targetMedicineId =
          isBulk && !medicineId && sale.items && sale.items.length === 1
            ? sale.items[0].medicineId
            : isBulk
              ? medicineId
              : sale.medicineId;

        if (isBulk) {
          // Bulk sale (single or multi item): update specific item + restock that medicine
          setMedicines((prev) =>
            prev.map((m) =>
              m.id === targetMedicineId
                ? { ...m, quantity: m.quantity + rqty }
                : m,
            ),
          );
          setSales((prev) =>
            prev.map((s) => {
              if (s.id !== saleId) return s;
              const updatedItems = s.items?.map((item) =>
                item.medicineId === targetMedicineId
                  ? {
                      ...item,
                      returnedQuantity: (item.returnedQuantity || 0) + rqty,
                    }
                  : item,
              );
              return {
                ...s,
                returnedQuantity: (s.returnedQuantity || 0) + rqty,
                items: updatedItems,
              };
            }),
          );
        } else {
          // Single-item sale
          setMedicines((prev) =>
            prev.map((m) =>
              m.id === sale.medicineId
                ? { ...m, quantity: m.quantity + rqty }
                : m,
            ),
          );
          setSales((prev) =>
            prev.map((s) =>
              s.id === saleId
                ? { ...s, returnedQuantity: (s.returnedQuantity || 0) + rqty }
                : s,
            ),
          );
        }
      }

      setReturningSale(null);
      setReturningMedicineId("");
      setReturnQty("1");
      setSellSuccess(`Returned ${rqty} items to inventory.`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Return failed.";
      setSellError(msg);
    } finally {
      setProcessingSale(false);
    }
  }

  async function handleDeleteSale(saleId: string) {
    setSaleHistoryError("");
    setSaleHistorySuccess("");
    setDeletingSaleId(saleId);
    try {
      await deleteSale(saleId);
      setSales((prev) => prev.filter((s) => s.id !== saleId));
      setConfirmDeleteSaleId(null);
      setSaleHistorySuccess("Sale record deleted.");
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Failed to delete sale record.";
      setSaleHistoryError(msg);
    } finally {
      setDeletingSaleId(null);
    }
  }

  async function handleClearAllSales() {
    setSaleHistoryError("");
    setSaleHistorySuccess("");
    setClearAllConfirm(true);
  }

  async function confirmClearAllSales() {
    setSaleHistoryError("");
    setSaleHistorySuccess("");
    try {
      await clearSales();
      setSales([]);
      setClearAllConfirm(false);
      setSaleHistorySuccess("All sales history cleared.");
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Failed to clear sales history.";
      setSaleHistoryError(msg);
      setClearAllConfirm(false);
    }
  }

  const pageTitle =
    page === "dashboard"
      ? "Dashboard"
      : page === "inventory"
        ? "Inventory"
        : page === "add"
          ? draft.id
            ? "Edit medicine"
            : "Add medicine"
          : "Daily sell";
  const pageSubtitle =
    page === "dashboard"
      ? "Stock health at a glance"
      : page === "inventory"
        ? `${filteredMedicines.length} of ${medicines.length} items`
        : page === "add"
          ? "Saved straight to your inventory"
          : `Today: ${formatRs(todaySalesAmount)} from ${todaySalesCount} ${todaySalesCount === 1 ? "sale" : "sales"}`;

  return (
    <div className="min-h-screen">
      <div className="flex min-h-screen">
        {/* Sidebar (tablet & desktop) */}
        <aside
          className="hidden md:flex sticky top-0 h-screen w-64 flex-shrink-0 flex-col"
          style={{ backgroundColor: "var(--rail)", color: "var(--rail-ink)" }}
        >
          <div className="flex items-center gap-3 px-5 pt-6 pb-8">
            <BrandMark size={48} />
            <div className="min-w-0">
              <div className="font-space leading-tight text-[15px] text-white">
                Brothers Pharmacy
              </div>
              <div className="text-xs" style={{ color: "var(--rail-soft)" }}>
                Inventory &amp; sales
              </div>
            </div>
          </div>

          <nav className="flex-1 px-3" aria-label="Main">
            <div className="relative space-y-1">
              <span
                className="nav-capsule"
                style={{ transform: `translateY(${activeNavIndex * 48}px)` }}
                aria-hidden
              />
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = page === item.key;
                return (
                  <button
                    key={item.key}
                    onClick={() => goTo(item.key)}
                    aria-current={active ? "page" : undefined}
                    className={`relative z-[1] w-full h-11 flex items-center gap-3 px-4 rounded-full text-sm font-semibold ${active ? "" : "hover:bg-white/5"}`}
                    style={{ color: active ? "var(--on-accent)" : "var(--rail-ink)" }}
                  >
                    <Icon size={18} />
                    {item.label}
                  </button>
                );
              })}
            </div>
          </nav>

          <div className="px-4 pb-5 space-y-3">
            {canInstall && (
              <button
                onClick={install}
                className="w-full flex items-center gap-3 px-4 h-11 rounded-full text-sm font-semibold hover:bg-white/10"
                style={{ border: "1px solid var(--rail-line)", color: "#fff" }}
              >
                <MonitorDown size={17} />
                Install app
              </button>
            )}
            <div className="px-1 text-xs leading-relaxed" style={{ color: "var(--rail-soft)" }}>
              Brothers Pharmacy by Shezi Digital Med &copy; 2025
            </div>
          </div>
        </aside>

        {/* Main Column */}
        <div className="flex-1 min-w-0">
          <header
            className="sticky top-0 z-30 flex items-center gap-3 px-4 sm:px-6 py-3"
            style={{
              backgroundColor: "color-mix(in srgb, var(--bg) 82%, transparent)",
              backdropFilter: "blur(14px)",
              WebkitBackdropFilter: "blur(14px)",
              borderBottom: `1px solid ${theme.line}`,
              paddingTop: "max(0.75rem, env(safe-area-inset-top))",
            }}
          >
            <BrandMark size={38} className="md:hidden" />
            <div className="min-w-0">
              <h1 key={pageTitle} className="anim-banner text-lg sm:text-xl font-space leading-tight truncate">
                {pageTitle}
              </h1>
              <p className="text-xs truncate" style={{ color: theme.inkSoft }}>
                {pageSubtitle}
              </p>
            </div>
            <div className="ml-auto flex items-center gap-2 flex-shrink-0">
              {isFirebaseConfigured && <SyncChip online={online} pending={pendingWrites} />}
              {canInstall && (
                <button
                  onClick={install}
                  className="md:hidden flex items-center justify-center rounded-full"
                  style={{
                    width: 36,
                    height: 36,
                    backgroundColor: "var(--rx)",
                    color: "var(--on-accent)",
                  }}
                  aria-label="Install app"
                  title="Install app"
                >
                  <MonitorDown size={16} />
                </button>
              )}
              <button
                onClick={toggleDark}
                className="flex items-center justify-center rounded-full"
                style={{
                  width: 36,
                  height: 36,
                  backgroundColor: theme.card,
                  border: `1px solid ${theme.line}`,
                }}
                aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
                title={dark ? "Light theme" : "Dark theme"}
              >
                <span key={dark ? "sun" : "moon"} className="anim-cross inline-flex">
                  {dark ? <Sun size={16} /> : <Moon size={16} />}
                </span>
              </button>
            </div>
          </header>

          <main className="px-4 sm:px-6 py-5 space-y-6 pb-32 md:pb-10 max-w-[1440px]">
            {/* Offline notice */}
            {isFirebaseConfigured && !online && (
              <div
                className="anim-banner rounded-2xl px-4 py-3 text-sm flex items-start gap-3"
                style={{ backgroundColor: "var(--amber-soft)", color: "var(--amber-ink)" }}
              >
                <WifiOff size={18} className="flex-shrink-0 mt-0.5" />
                <span>
                  <strong>You&apos;re offline.</strong> Keep selling and updating stock: changes
                  are saved on this device and upload automatically when the connection is back.
                </span>
              </div>
            )}

            {/* iPhone / iPad install hint */}
            {showIOSHint && !iosHintDismissed && (
              <div
                className="anim-banner md:hidden rounded-2xl px-4 py-3 text-sm flex items-start gap-3"
                style={{ backgroundColor: "var(--rx-soft)", color: "var(--rx-ink)" }}
              >
                <Share size={18} className="flex-shrink-0 mt-0.5" />
                <span className="flex-1">
                  Install this app: tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>.
                </span>
                <button
                  onClick={() => setIosHintDismissed(true)}
                  className="p-1 -m-1 rounded-full"
                  aria-label="Dismiss"
                >
                  <X size={16} />
                </button>
              </div>
            )}

            {/* Firebase Not Configured Banner */}
            {!isFirebaseConfigured && (
              <div
                className="rounded-lg px-4 py-3 text-sm flex items-center gap-3"
                style={{ backgroundColor: palette.amberSoft, color: "var(--amber-ink)" }}
              >
                <Database size={18} />
                <span>
                  <strong>Firebase not configured.</strong> Add your Firebase
                  credentials to{" "}
                  <code className="font-mono font-bold">.env.local</code> to
                  enable data persistence.
                </span>
              </div>
            )}

            {/* Loading State */}
            {loading && (
              <div className="flex items-center justify-center py-16">
                <div className="flex flex-col items-center gap-3">
                  <Loader2
                    size={32}
                    className="animate-spin"
                    style={{ color: palette.mintDeep }}
                  />
                  <p
                    className="text-sm font-medium"
                    style={{ color: theme.inkSoft }}
                  >
                    {online ? "Loading inventory…" : "Loading inventory saved on this device…"}
                  </p>
                </div>
              </div>
            )}

            {/* Error State */}
            {error && !loading && (
              <div
                className="rounded-lg px-4 py-3 text-sm flex items-center gap-3"
                style={{ backgroundColor: palette.redSoft, color: "var(--red-ink)" }}
              >
                <CircleAlert size={18} />
                <span>{error}</span>
                <button
                  onClick={fetchMedicines}
                  className="ml-auto flex items-center gap-1 px-3 py-1 rounded-full text-xs font-semibold"
                  style={{ backgroundColor: "var(--surface)", color: palette.ink }}
                >
                  <RefreshCw size={12} />
                  Retry
                </button>
              </div>
            )}

            {/* Dashboard View */}
            {page === "dashboard" && !loading && (
              <div className="stagger space-y-4">
                <section
                  aria-label="Stock health"
                  className="strip strip-wrap grid-cols-2 lg:grid-cols-4"
                  style={{ "--i": 0 } as React.CSSProperties}
                >
                  <StatCell icon={Boxes} label="Medicines" value={stats.total} />
                  <StatCell
                    icon={AlertTriangle}
                    label={`Low stock (${LOW_STOCK_THRESHOLD} or fewer)`}
                    value={stats.low}
                    tone={stats.low > 0 ? "amber" : "ink"}
                  />
                  <StatCell
                    icon={CircleAlert}
                    label="Expired"
                    value={stats.expired}
                    tone={stats.expired > 0 ? "red" : "ink"}
                  />
                  <StatCell icon={Package} label="Categories" value={stats.categories} />
                </section>

                <div
                  className="grid 2xl:grid-cols-5 gap-4"
                  style={{ "--i": 1 } as React.CSSProperties}
                >
                  <section
                    aria-label="Sales"
                    className="strip strip-stack sm:grid-cols-3 2xl:col-span-3"
                  >
                    <StatCell icon={Receipt} label="Total sales" value={profitLoss.revenue} format={formatRs} />
                    <StatCell icon={ShoppingCart} label="Cost of goods sold" value={profitLoss.cost} format={formatRs} />
                    <StatCell
                      icon={TrendingUp}
                      label={profitLoss.profit >= 0 ? "Profit" : "Loss"}
                      value={profitLoss.profit}
                      format={formatSignedRs}
                      tone={profitLoss.profit >= 0 ? "mint" : "red"}
                    />
                  </section>
                  <section
                    aria-label="Stock value"
                    className="strip strip-stack sm:grid-cols-2 2xl:col-span-2"
                  >
                    <StatCell icon={ShoppingCart} label="Stock at buying price" value={stats.buyingValue} format={formatRs} />
                    <StatCell icon={Receipt} label="Stock at selling price" value={stats.sellingValue} format={formatRs} />
                  </section>
                </div>

                {medicines.length > 0 && (
                  <>
                    <div className="grid lg:grid-cols-3 gap-4" style={{ "--i": 2 } as React.CSSProperties}>
                      <LabelCard className="lg:col-span-2">
                        <div className="flex items-center gap-2 mb-3">
                          <TrendingUp
                            size={16}
                            style={{ color: palette.mintDeep }}
                          />
                          <h2 className="font-semibold font-space">
                            Stock by category
                          </h2>
                        </div>
                        <div style={{ width: "100%", height: 260 }}>
                          <ResponsiveContainer>
                            <BarChart data={stockByCategory}>
                              <CartesianGrid
                                strokeDasharray="3 3"
                                stroke={theme.line}
                              />
                              <XAxis
                                dataKey="category"
                                tick={{ fontSize: 12, fill: theme.inkSoft }}
                              />
                              <YAxis
                                tick={{ fontSize: 12, fill: theme.inkSoft }}
                              />
                              <Tooltip
                                contentStyle={{
                                  fontSize: 12,
                                  borderRadius: 10,
                                  background: "var(--surface)",
                                  border: "1px solid var(--line)",
                                  color: "var(--ink)",
                                }}
                                cursor={{ fill: "var(--rx-soft)", opacity: 0.6 }}
                              />
                              <Bar
                                dataKey="quantity"
                                fill={palette.mintDeep}
                                radius={[6, 6, 0, 0]}
                              />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      </LabelCard>

                      <LabelCard>
                        <div className="flex items-center gap-2 mb-3">
                          <CalendarClock
                            size={16}
                            style={{ color: palette.amber }}
                          />
                          <h2 className="font-semibold font-space">
                            Expiry status
                          </h2>
                        </div>
                        <div style={{ width: "100%", height: 220 }}>
                          <ResponsiveContainer>
                            <PieChart>
                              <Pie
                                data={expiryBreakdown}
                                dataKey="value"
                                nameKey="name"
                                innerRadius={45}
                                outerRadius={75}
                                paddingAngle={3}
                              >
                                {expiryBreakdown.map((entry, i) => (
                                  <Cell key={i} fill={entry.color} />
                                ))}
                              </Pie>
                              <Legend wrapperStyle={{ fontSize: 11 }} />
                              <Tooltip
                                contentStyle={{
                                  fontSize: 12,
                                  borderRadius: 10,
                                  background: "var(--surface)",
                                  border: "1px solid var(--line)",
                                  color: "var(--ink)",
                                }}
                                cursor={{ fill: "var(--rx-soft)", opacity: 0.6 }}
                              />
                            </PieChart>
                          </ResponsiveContainer>
                        </div>
                      </LabelCard>
                    </div>

<div className="grid lg:grid-cols-2 gap-4" style={{ "--i": 3 } as React.CSSProperties}>
                      <LabelCard>
                        <h2 className="font-semibold mb-3 font-space">
                          Recent medicines
                        </h2>
                        <div className="space-y-2 max-h-80 overflow-y-auto op-scroll pr-1">
                          {recentMedicines.map((m) => (
                            <div
                              key={m.id}
                              className="flex items-center justify-between text-sm py-1.5"
                              style={{
                                borderBottom: `1px solid ${theme.line}`,
                              }}
                            >
                              <div>
                                <div className="font-medium">{m.name}</div>
                                <div
                                  className="text-xs font-mono"
                                  style={{ color: theme.inkSoft }}
                                >
                                  {m.batchNo}
                                </div>
                              </div>
                              <Pill tone="mint">{m.quantity} in stock</Pill>
                            </div>
                          ))}
                        </div>
                      </LabelCard>

                      <LabelCard>
                        <h2 className="font-semibold mb-3 font-space">
                          Low stock
                        </h2>
                        {lowStockList.length === 0 ? (
                          <p
                            className="text-sm"
                            style={{ color: theme.inkSoft }}
                          >
                            Nothing running low right now.
                          </p>
                        ) : (
                          <div className="space-y-2 max-h-80 overflow-y-auto op-scroll pr-1">
                            {lowStockList.map((m) => (
                              <div
                                key={m.id}
                                className="flex items-center justify-between text-sm py-1.5"
                                style={{
                                  borderBottom: `1px solid ${theme.line}`,
                                }}
                              >
                                <div className="font-medium">{m.name}</div>
                                <Pill tone="amber">{m.quantity} left</Pill>
                              </div>
                            ))}
                          </div>
                        )}
                      </LabelCard>
                    </div>

                    <LabelCard style={{ "--i": 4 } as React.CSSProperties}>
                      <div className="flex items-center gap-2 mb-3">
                        <CalendarClock
                          size={16}
                          style={{ color: palette.red }}
                        />
                        <h2 className="font-semibold font-space">
                          Expiring and expired
                        </h2>
                        {expiringMedicines.length > 0 && (
                          <span className="ml-auto text-xs" style={{ color: theme.inkSoft }}>
                            {expiringMedicines.length} {expiringMedicines.length === 1 ? "item" : "items"}
                          </span>
                        )}
                      </div>
                      {deleteNotice && (
                        <div
                          key={deleteNotice.text}
                          role="status"
                          className="anim-banner mb-3 px-3 py-2 rounded-xl text-sm flex items-center gap-2"
                          style={{
                            backgroundColor: deleteNotice.isError ? palette.redSoft : palette.mint,
                            color: deleteNotice.isError ? "var(--red-ink)" : palette.mintDeeper,
                          }}
                        >
                          <span className="flex-1">{deleteNotice.text}</span>
                          <button
                            onClick={() => setDeleteNotice(null)}
                            className="p-1 -m-1 rounded-full"
                            aria-label="Dismiss"
                          >
                            <X size={14} />
                          </button>
                        </div>
                      )}
                      {expiringMedicines.length === 0 ? (
                        <p
                          className="text-sm"
                          style={{ color: theme.inkSoft }}
                        >
                          No medicines are expired or expiring soon.
                        </p>
                      ) : (
                        <div className="space-y-2 max-h-80 overflow-y-auto op-scroll pr-1">
                          {expiringMedicines.map((m) => {
                            const status = expiryStatus(m.expiryDate);
                            return (
                              <div
                                key={m.id}
                                className="flex items-center justify-between text-sm py-1.5"
                                style={{
                                  borderBottom: `1px solid ${theme.line}`,
                                }}
                              >
                                <div className="min-w-0">
                                  <div className="font-medium truncate">{m.name}</div>
                                  <div
                                    className="text-xs font-mono"
                                    style={{ color: theme.inkSoft }}
                                  >
                                    Expires {m.expiryDate}
                                    {m.batchNo && m.batchNo !== "N/A" ? ` · Batch ${m.batchNo}` : ""}
                                    {` · ${m.quantity} in stock`}
                                  </div>
                                </div>
                                <div className="flex items-center gap-2 flex-shrink-0">
                                  <Pill tone={status === "expired" ? "red" : "amber"}>
                                    {status === "expired"
                                      ? "Expired"
                                      : `${daysUntil(m.expiryDate)} days left`}
                                  </Pill>
                                  <button
                                    onClick={() => {
                                      setDeleteNotice(null);
                                      setMedicineToDelete(m);
                                    }}
                                    className="p-1.5 rounded-full"
                                    style={{
                                      backgroundColor: palette.redSoft,
                                      color: "var(--red-ink)",
                                    }}
                                    title={`Delete ${m.name}`}
                                    aria-label={`Delete ${m.name}`}
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </LabelCard>
                  </>
                )}

                {medicines.length === 0 && isFirebaseConfigured && !error && (
                  <div className="text-center py-12">
                    <Package
                      size={40}
                      className="mx-auto mb-3"
                      style={{ color: theme.inkSoft }}
                    />
                    <p className="font-medium" style={{ color: theme.inkSoft }}>
                      No medicines in inventory yet.
                    </p>
                    <button
                      onClick={() => {
                        setPage("add");
                        setDraft(emptyDraft());
                        setSuccessMessage("");
                      }}
                      className="mt-3 px-4 py-2 rounded-full text-sm font-semibold"
                      style={{
                        backgroundColor: palette.mintDeep,
                        color: "var(--on-accent)",
                      }}
                    >
                      Add your first medicine
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Inventory Table */}
            {page === "inventory" && !loading && (
              <LabelCard className="anim-view">
                {deleteNotice && (
                  <div
                    key={deleteNotice.text}
                    role="status"
                    className="anim-banner mb-4 px-3 py-2 rounded-xl text-sm flex items-center gap-2"
                    style={{
                      backgroundColor: deleteNotice.isError ? palette.redSoft : palette.mint,
                      color: deleteNotice.isError ? "var(--red-ink)" : palette.mintDeeper,
                    }}
                  >
                    <span className="flex-1">{deleteNotice.text}</span>
                    <button
                      onClick={() => setDeleteNotice(null)}
                      className="p-1 -m-1 rounded-full"
                      aria-label="Dismiss"
                    >
                      <X size={14} />
                    </button>
                  </div>
                )}
                <div className="flex flex-col sm:flex-row gap-3 mb-4">
                  <div
                    className="flex items-center gap-2 flex-1 px-3 py-2 rounded-full"
                    style={{
                      backgroundColor: theme.bg,
                      border: `1px solid ${theme.line}`,
                    }}
                  >
                    <Search size={15} style={{ color: theme.inkSoft }} />
                    <input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search by name or batch number"
                      className="bg-transparent outline-none text-sm flex-1"
                      style={{ color: theme.ink }}
                    />
                  </div>
                  <select
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                    className="px-3 py-2 rounded-full text-sm outline-none"
                    style={{
                      backgroundColor: theme.bg,
                      border: `1px solid ${theme.line}`,
                      color: theme.ink,
                    }}
                  >
                    <option>All</option>
                    {allCategoryOptions.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                  <button
                    onClick={fetchMedicines}
                    className="flex items-center gap-1 px-3 py-2 rounded-full text-sm"
                    style={{
                      backgroundColor: theme.bg,
                      border: `1px solid ${theme.line}`,
                      color: theme.ink,
                    }}
                  >
                    <RefreshCw size={14} />
                    Refresh
                  </button>
                </div>

<div className="overflow-x-auto op-scroll">
                  <div style={{ maxHeight: 560, overflowY: "auto" }}>
                  <table className="rows w-full text-sm">
                    <thead>
                      <tr
                        className="text-left sticky top-0 z-10"
                        style={{
                          color: theme.inkSoft,
                          backgroundColor: theme.card,
                        }}
                      >
                        <th className="py-3 pr-4 text-xs font-semibold">
                          Medicine
                        </th>
                        <th className="py-3 pr-4 text-xs font-semibold">
                          Category
                        </th>
                        <th className="py-3 pr-4 text-xs font-semibold">
                          Qty
                        </th>
                        <th className="py-3 pr-4 text-xs font-semibold">
                          Buy Price
                        </th>
                        <th className="py-3 pr-4 text-xs font-semibold">
                          Buy Disc
                        </th>
                        <th className="py-3 pr-4 text-xs font-semibold">
                          Price
                        </th>
                        <th className="py-3 pr-4 text-xs font-semibold">
                          Expiry
                        </th>
                        <th className="py-3 pr-4 text-xs font-semibold">
                          Action
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredMedicines.map((m) => {
                        const status = expiryStatus(m.expiryDate);
                        return (
                          <tr
                            key={m.id}
                            style={{ borderTop: `1px solid ${theme.line}` }}
                          >
                            <td className="py-2.5 pr-4">
                              <div className="font-medium">{m.name}</div>
                              <div
                                className="text-xs font-mono flex items-center gap-2 flex-wrap"
                                style={{ color: theme.inkSoft }}
                              >
                                <span>{m.batchNo || "N/A"}</span>
                                {m.barcode && (
                                  <span className="inline-flex items-center gap-1 opacity-80 text-[11px] px-1.5 py-0.2 rounded bg-black/5 dark:bg-white/5">
                                    <Barcode size={12} /> {m.barcode}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 pr-4">{m.category}</td>
                            <td className="py-2.5 pr-4">
                              {m.quantity <= LOW_STOCK_THRESHOLD ? (
                                <Pill tone="amber">{m.quantity}</Pill>
                              ) : (
                                m.quantity
                              )}
                            </td>
                            <td className="py-2.5 pr-4">
                              {m.buyingDiscount > 0 ? (
                                <>
                                  <span
                                    style={{
                                      color: theme.inkSoft,
                                      textDecoration: "line-through",
                                    }}
                                  >
                                    {m.purchasePrice.toFixed(2)}
                                  </span>{" "}
                                  <span
                                    className="font-semibold"
                                    style={{ color: palette.mintDeeper }}
                                  >
                                    {effectiveCost(
                                      m.purchasePrice,
                                      m.buyingDiscount,
                                    ).toFixed(2)}
                                  </span>
                                </>
                              ) : (
                                m.purchasePrice.toFixed(2)
                              )}
                            </td>
                            <td className="py-2.5 pr-4">
                              {m.buyingDiscount > 0 ? (
                                <Pill tone="mint">{m.buyingDiscount}%</Pill>
                              ) : (
                                <span style={{ color: theme.inkSoft }}>-</span>
                              )}
                            </td>
                            <td className="py-2.5 pr-4">
                              {formatRs(m.sellingPrice)}
                            </td>
                            <td className="py-2.5 pr-4">
                              {m.expiryDate ? (
                                <>
                                  {status === "expired" && (
                                    <Pill tone="red">{m.expiryDate}</Pill>
                                  )}
                                  {status === "soon" && (
                                    <Pill tone="amber">{m.expiryDate}</Pill>
                                  )}
                                  {status === "fresh" && (
                                    <span>{m.expiryDate}</span>
                                  )}
                                  {status === "none" && (
                                    <span>{m.expiryDate}</span>
                                  )}
                                </>
                              ) : (
                                <span style={{ color: theme.inkSoft }}>—</span>
                              )}
                            </td>
                            <td className="py-2.5 pr-4">
                              <div className="flex gap-2">
                                <button
                                  onClick={() => startEdit(m)}
                                  className="p-1.5 rounded-full"
                                  style={{
                                    backgroundColor: palette.mint,
                                    color: palette.mintDeeper,
                                  }}
                                >
                                  <Pencil size={14} />
                                </button>
                                <button
                                  onClick={() => {
                                    setDeleteNotice(null);
                                    setMedicineToDelete(m);
                                  }}
                                  title={`Delete ${m.name}`}
                                  aria-label={`Delete ${m.name}`}
                                  className="p-1.5 rounded-full"
                                  style={{
                                    backgroundColor: palette.redSoft,
                                    color: "var(--red-ink)",
                                  }}
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
{filteredMedicines.length === 0 && (
                        <tr>
                          <td
                            colSpan={8}
                            className="py-6 text-center text-sm"
                            style={{ color: theme.inkSoft }}
                          >
                            {medicines.length === 0
                              ? "No medicines in inventory yet."
                              : "No medicines match your search."}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                  </div>
                </div>
              </LabelCard>
            )}

            {/* Form View */}
            {page === "add" && !loading && (
              <LabelCard className="anim-view max-w-4xl">
                <div className="mb-4 pb-3 border-b" style={{ borderColor: theme.line }}>
                  <h2 className="text-base sm:text-lg font-bold font-space flex items-center gap-2">
                    <PlusCircle size={18} style={{ color: palette.mintDeep }} />
                    {draft.id ? "Edit Medicine" : "Add New Medicine"}
                  </h2>
                  <p className="text-xs mt-0.5" style={{ color: theme.inkSoft }}>
                    Only <strong>Medicine Name</strong> is required. All other fields are optional.
                  </p>
                </div>

                <form
                  onSubmit={saveDraft}
                  onKeyDown={focusNextFieldOnEnter}
                  className="grid sm:grid-cols-2 gap-4"
                >
                  <Field
                    enterKeyHint="next"
                    label="Medicine Name"
                    required
                    placeholder="e.g. PANADOL 500MG"
                    value={draft.name}
                    onChange={(v: string) =>
                      setDraft({ ...draft, name: v.toUpperCase() })
                    }
                  />

                  {/* Barcode Field with Camera Scan Button */}
                  <div>
                    <div className="flex items-center justify-between">
                      <label
                        className="text-xs font-semibold flex items-center gap-1.5"
                        style={{ color: theme.inkSoft }}
                      >
                        <span>Barcode / QR Code</span>
                        <span className="text-[10px] opacity-60 font-sans normal-case">
                          optional
                        </span>
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setScannerContext("draft");
                          setScanFeedback(null);
                          setScannerOpen(true);
                        }}
                        className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-md transition-colors"
                        style={{
                          backgroundColor: "var(--rx-soft)",
                          color: palette.mintDeep,
                        }}
                        title="Scan barcode with camera"
                      >
                        <Camera size={13} />
                        <span>Scan Camera</span>
                      </button>
                    </div>
                    <div className="relative mt-1 flex items-center">
                      <input
                        type="text"
                        enterKeyHint="next"
                        value={draft.barcode}
                        placeholder="Scan or enter barcode / QR code"
                        onChange={(e) =>
                          setDraft({ ...draft, barcode: e.target.value.trim() })
                        }
                        className="w-full px-3 py-2 rounded-lg text-sm outline-none font-mono"
                        style={{
                          backgroundColor: theme.bg,
                          border: `1px solid ${theme.line}`,
                          color: theme.ink,
                        }}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <label
                        className="text-xs font-semibold flex items-center gap-1.5"
                        style={{ color: theme.inkSoft }}
                      >
                        <span>Category</span>
                        <span className="text-[10px] opacity-60 font-sans normal-case">
                          optional
                        </span>
                      </label>
                    </div>
                    <select
                      value={draft.category}
                      onChange={(e) =>
                        setDraft({ ...draft, category: e.target.value })
                      }
                      className="w-full mt-1 px-3 py-2 rounded-lg text-sm outline-none"
                      style={{
                        backgroundColor: theme.bg,
                        border: `1px solid ${theme.line}`,
                        color: theme.ink,
                      }}
                    >
                      {CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                      <option value={CUSTOM_CATEGORY}>Custom...</option>
                    </select>
                    {draft.category === CUSTOM_CATEGORY && (
                      <input
                        type="text"
                        enterKeyHint="next"
                        value={customCategory}
                        onChange={(e) => setCustomCategory(e.target.value)}
                        placeholder="e.g. Beauty Cream"
                        className="w-full mt-1 px-3 py-2 rounded-lg text-sm outline-none"
                        style={{
                          backgroundColor: theme.bg,
                          border: `1px solid ${theme.line}`,
                          color: theme.ink,
                        }}
                      />
                    )}
                  </div>

                  <Field
                    enterKeyHint="next"
                    label="Batch Number"
                    placeholder="e.g. B-1029 (defaults to N/A)"
                    value={draft.batchNo}
                    onChange={(v: string) =>
                      setDraft({ ...draft, batchNo: v.toUpperCase() })
                    }
                    mono
                  />
                  <Field
                    enterKeyHint="next"
                    label="Quantity"
                    type="number"
                    placeholder="0"
                    value={draft.quantity}
                    onChange={(v: string) =>
                      setDraft({ ...draft, quantity: v })
                    }
                  />
                  <Field
                    enterKeyHint="next"
                    label="Buying Price"
                    type="number"
                    placeholder="0.00"
                    value={draft.purchasePrice}
                    onChange={(v: string) =>
                      setDraft({ ...draft, purchasePrice: v })
                    }
                  />
                  <Field
                    enterKeyHint="next"
                    label="Selling Price"
                    type="number"
                    placeholder="0.00"
                    value={draft.sellingPrice}
                    onChange={(v: string) =>
                      setDraft({ ...draft, sellingPrice: v })
                    }
                  />
                  <div>
                    <Field
                    enterKeyHint="next"
                      label="Buying Discount (%)"
                      type="number"
                      placeholder="0"
                      value={draft.buyingDiscount}
                      onChange={(v: string) =>
                        setDraft({ ...draft, buyingDiscount: v })
                      }
                    />
                    {Number(draft.purchasePrice) > 0 &&
                      Number(draft.buyingDiscount) > 0 && (
                        <div
                          className="mt-2 px-3 py-2 rounded-lg text-xs font-mono"
                          style={{
                            backgroundColor: palette.mint,
                            color: palette.mintDeeper,
                          }}
                        >
                          Buying Rate after Discount:{" "}
                          <strong>
                            {effectiveCost(
                              Number(draft.purchasePrice),
                              Number(draft.buyingDiscount),
                            ).toFixed(2)}
                          </strong>
                        </div>
                      )}
                  </div>
                  <Field
                    enterKeyHint="next"
                    label="Supplier"
                    placeholder="e.g. Medico Pharma"
                    value={draft.supplier}
                    onChange={(v: string) =>
                      setDraft({ ...draft, supplier: v })
                    }
                  />
                  <Field
                    enterKeyHint="done"
                    label="Expiry Date"
                    type="date"
                    value={draft.expiryDate}
                    onChange={(v: string) =>
                      setDraft({ ...draft, expiryDate: v })
                    }
                  />

                  {successMessage && (
                    <div
                      className="anim-banner sm:col-span-2 text-sm px-3 py-2 rounded-xl"
                      style={{
                        backgroundColor: palette.mint,
                        color: palette.mintDeeper,
                      }}
                    >
                      {successMessage}
                    </div>
                  )}

                  {formError && (
                    <div
                      className="anim-banner sm:col-span-2 text-sm px-3 py-2 rounded-xl"
                      style={{
                        backgroundColor: palette.redSoft,
                        color: "var(--red-ink)",
                      }}
                    >
                      {formError}
                    </div>
                  )}

                  <div className="sm:col-span-2 flex gap-3 pt-2">
                    <button
                      type="submit"
                      disabled={saving}
                      className="px-5 py-2.5 rounded-full text-sm font-semibold flex items-center gap-2 disabled:opacity-60"
                      style={{
                        backgroundColor: palette.mintDeep,
                        color: "var(--on-accent)",
                      }}
                    >
                      {saving && <Loader2 size={16} className="animate-spin" />}
                      {saving
                        ? "Saving..."
                        : draft.id
                          ? "Save Changes"
                          : "Save Medicine"}
                    </button>
                    {draft.id && (
                      <button
                        type="button"
                        onClick={() => {
                          setDraft(emptyDraft());
                          setFormError("");
                          setSuccessMessage("");
                        }}
                        className="px-5 py-2.5 rounded-full text-sm font-semibold"
                        style={{
                          backgroundColor: theme.bg,
                          border: `1px solid ${theme.line}`,
                          color: theme.ink,
                        }}
                      >
                        Cancel Edit
                      </button>
                    )}
                  </div>
                </form>
              </LabelCard>
            )}

            {/* Daily Sell View */}
            {page === "dailySell" && !loading && (
              <div className="anim-view grid lg:grid-cols-2 gap-6 items-start">
                {/* ── Cart / Bulk Sell Form ── */}
                <LabelCard>
                  <div className="flex items-center justify-between mb-4 gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      <ShoppingCart
                        size={18}
                        style={{ color: palette.mintDeep }}
                      />
                      <h2 className="font-semibold font-space">
                        New Sale (Bulk)
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setScannerContext("cart");
                        setScanFeedback(null);
                        setScannerOpen(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold shadow-xs transition-transform active:scale-95"
                      style={{
                        backgroundColor: palette.mintDeep,
                        color: "var(--on-accent)",
                      }}
                      title="Open Live Camera Scanner to scan medicines into cart"
                    >
                      <Camera size={14} />
                      <span>Scan Barcode</span>
                    </button>
                  </div>

                  {sellSuccess && (
                    <div
                      className="anim-banner mb-3 px-3 py-2 rounded-xl text-sm flex items-center gap-2"
                      style={{
                        backgroundColor: palette.mint,
                        color: palette.mintDeeper,
                      }}
                    >
                      <RotateCcw size={14} />
                      {sellSuccess}
                    </div>
                  )}

                  {/* Quick Barcode Scan / Handheld Scanner Input */}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (quickScanInput.trim()) {
                        handleScanMedicine(quickScanInput.trim());
                        setQuickScanInput("");
                      }
                    }}
                    className="flex items-center gap-2 mb-3 p-2 rounded-xl"
                    style={{
                      backgroundColor: theme.bg,
                      border: `1px solid ${theme.line}`,
                    }}
                  >
                    <div
                      className="p-1.5 rounded-lg flex-shrink-0"
                      style={{
                        backgroundColor: "var(--rx-soft)",
                        color: palette.mintDeep,
                      }}
                    >
                      <ScanLine size={16} />
                    </div>
                    <input
                      type="text"
                      value={quickScanInput}
                      onChange={(e) => setQuickScanInput(e.target.value)}
                      placeholder="Scan barcode or type & press Enter..."
                      className="flex-1 bg-transparent text-xs sm:text-sm outline-none font-mono min-w-0"
                      style={{ color: theme.ink }}
                    />
                    <button
                      type="submit"
                      disabled={!quickScanInput.trim()}
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-40 transition-colors flex-shrink-0"
                      style={{
                        backgroundColor: palette.mintDeep,
                        color: "var(--on-accent)",
                      }}
                    >
                      Add to Cart
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setScannerContext("cart");
                        setScanFeedback(null);
                        setScannerOpen(true);
                      }}
                      className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 transition-colors flex-shrink-0"
                      style={{ color: palette.mintDeep }}
                      title="Open Live Camera Scanner"
                    >
                      <Camera size={16} />
                    </button>
                  </form>

                  {/* Add to Cart Row */}
                  <div
                    className="space-y-3 mb-4 p-3 rounded-lg"
                    style={{
                      backgroundColor: theme.bg,
                      border: `1px solid ${theme.line}`,
                    }}
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                      <div className="sm:col-span-12">
                        <label
                          className="text-xs font-semibold"
                          style={{ color: palette.inkSoft }}
                        >
                          Medicine
                        </label>
                        <div className="relative mt-1" ref={cartSearchRef}>
                          {/* Selected medicine display */}
                          <button
                            type="button"
                            onClick={() => {
                              setCartOpen((o) => !o);
                              setCartSearch("");
                            }}
                            className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm outline-none"
                            style={{
                              backgroundColor: theme.bg,
                              border: `1px solid ${theme.line}`,
                              color: theme.ink,
                            }}
                          >
                            <Search size={15} style={{ color: theme.inkSoft }} />
                            <span className="flex-1 min-w-0 text-left truncate">
                              {cartMedicineId
                                ? (() => {
                                    const sel = medicines.find(
                                      (m) => m.id === cartMedicineId,
                                    );
                                    return sel
                                      ? `${sel.name} (Stock: ${sel.quantity})`
                                      : "-- Select --";
                                  })()
                                : "-- Select --"}
                            </span>
                            <span
                              style={{ color: theme.inkSoft }}
                              className="text-xs"
                            >
                              {cartOpen ? "▲" : "▼"}
                            </span>
                          </button>

                          {/* Dropdown */}
                          {cartOpen && (
                            <div
                              className="absolute z-30 mt-1 w-full rounded-lg shadow-lg overflow-hidden"
                              style={{
                                backgroundColor: "var(--surface)",
                                border: `1px solid ${theme.line}`,
                              }}
                            >
                              {/* Search input */}
                              <div
                                className="flex items-center gap-2 px-3 py-2"
                                style={{
                                  borderBottom: `1px solid ${theme.line}`,
                                  backgroundColor: theme.bg,
                                }}
                              >
                                <Search
                                  size={14}
                                  style={{ color: theme.inkSoft }}
                                />
                                <input
                                  value={cartSearch}
                                  onChange={(e) =>
                                    setCartSearch(e.target.value)
                                  }
                                  placeholder="Type to search medicine..."
                                  autoFocus
                                  className="bg-transparent outline-none text-sm flex-1 min-w-0"
                                  style={{ color: theme.ink }}
                                />
                              </div>

                              {/* Results */}
                              <div
                                className="max-h-56 overflow-y-auto op-scroll"
                                style={{ backgroundColor: "var(--surface)" }}
                              >
                                {cartFilteredMedicines.length === 0 ? (
                                  <div
                                    className="px-3 py-3 text-sm"
                                    style={{ color: theme.inkSoft }}
                                  >
                                    No medicines match {cartSearch}.
                                  </div>
                                ) : (
                                  cartFilteredMedicines.map((m) => {
                                    const selected =
                                      m.id === cartMedicineId;
                                    return (
                                      <button
                                        key={m.id}
                                        type="button"
                                        onClick={() => {
                                          setCartMedicineId(m.id);
                                          setCartPrice("");
                                          setCartOpen(false);
                                          setCartSearch("");
                                        }}
                                        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-[var(--surface-2)]"
                                        style={{
                                          backgroundColor: selected
                                            ? palette.mint
                                            : "transparent",
                                          color: theme.ink,
                                          borderBottom: `1px solid ${theme.line}`,
                                        }}
                                      >
                                        <span className="min-w-0">
                                          <span className="block font-medium truncate">
                                            {m.name}
                                          </span>
                                          <span
                                            className="block text-xs font-mono"
                                            style={{ color: theme.inkSoft }}
                                          >
                                            Batch: {m.batchNo}
                                          </span>
                                        </span>
                                        <span
                                          className="flex-shrink-0 text-xs font-semibold"
                                          style={{ color: palette.mintDeeper }}
                                        >
                                          Stock: {m.quantity}
                                        </span>
                                      </button>
                                    );
                                  })
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="sm:col-span-3">
                        <label
                          className="text-xs font-semibold"
                          style={{ color: palette.inkSoft }}
                        >
                          Qty
                        </label>
                        <input
                          type="number"
                          min="1"
                          value={cartQuantity}
                          onChange={(e) => setCartQuantity(e.target.value)}
                          className="w-full mt-1 px-3 py-2 rounded-lg text-sm outline-none"
                          style={{
                            backgroundColor: theme.bg,
                            border: `1px solid ${theme.line}`,
                            color: theme.ink,
                          }}
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label
                          htmlFor="cart-price"
                          className="text-xs font-semibold"
                          style={{ color: palette.inkSoft }}
                        >
                          Price (Rs)
                        </label>
                        <input
                          id="cart-price"
                          type="number"
                          min="0"
                          step="any"
                          placeholder={
                            (
                              cartItems.find(
                                (i) => i.medicineId === cartMedicineId,
                              )?.unitPrice ??
                              medicines.find((m) => m.id === cartMedicineId)
                                ?.sellingPrice ??
                              0
                            ).toFixed(2)
                          }
                          value={cartPrice}
                          onChange={(e) => setCartPrice(e.target.value)}
                          className="w-full mt-1 px-3 py-2 rounded-lg text-sm outline-none font-mono"
                          style={{
                            backgroundColor: theme.bg,
                            border: `1px solid ${theme.line}`,
                            color: theme.ink,
                          }}
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <div className="flex items-center justify-between">
                          <label
                            className="text-xs font-semibold"
                            style={{ color: palette.inkSoft }}
                          >
                            Disc
                          </label>
                          <div className="flex items-center gap-0.5 text-[10px] font-semibold">
                            <button
                              type="button"
                              onClick={() => setItemDiscountType("percent")}
                              className={`px-1 py-0.5 rounded ${itemDiscountType === "percent" ? "font-bold" : "opacity-60"}`}
                              style={{
                                color:
                                  itemDiscountType === "percent"
                                    ? palette.mintDeep
                                    : theme.inkSoft,
                              }}
                            >
                              %
                            </button>
                            <span style={{ color: theme.line }}>/</span>
                            <button
                              type="button"
                              onClick={() => setItemDiscountType("amount")}
                              className={`px-1 py-0.5 rounded ${itemDiscountType === "amount" ? "font-bold" : "opacity-60"}`}
                              style={{
                                color:
                                  itemDiscountType === "amount"
                                    ? palette.mintDeep
                                    : theme.inkSoft,
                              }}
                            >
                              Rs
                            </button>
                          </div>
                        </div>
                        <input
                          type="number"
                          min="0"
                          placeholder="0"
                          value={itemDiscount}
                          onChange={(e) => setItemDiscount(e.target.value)}
                          className="w-full mt-1 px-3 py-2 rounded-lg text-sm outline-none font-mono"
                          style={{
                            backgroundColor: theme.bg,
                            border: `1px solid ${theme.line}`,
                            color: theme.ink,
                          }}
                        />
                      </div>
                      <div className="sm:col-span-3 flex items-end">
                        <button
                          type="button"
                          onClick={handleAddToCart}
                          className="w-full px-4 py-2 rounded-full text-sm font-semibold flex items-center justify-center gap-2"
                          style={{
                            backgroundColor: palette.mintDeep,
                            color: "var(--on-accent)",
                          }}
                        >
                          <PlusCircle size={15} />
                          Add to Cart
                        </button>
                      </div>
                    </div>

                    {cartMedicineId &&
                      (() => {
                        const med = medicines.find(
                          (m) => m.id === cartMedicineId,
                        );
                        if (!med) return null;
                        const qty = Number(cartQuantity) || 1;
                        const disc = Number(itemDiscount) || 0;
                        const inCart = cartItems.find(
                          (i) => i.medicineId === med.id,
                        );
                        const unitPrice =
                          parseTypedPrice(cartPrice) ??
                          inCart?.unitPrice ??
                          med.sellingPrice;
                        const { discountAmount, totalPrice } =
                          calculateItemTotals(
                            qty,
                            unitPrice,
                            disc,
                            itemDiscountType,
                          );
                        return (
                          <div
                            className="flex items-center justify-between text-xs pt-1 flex-wrap gap-1"
                            style={{ color: palette.inkSoft }}
                          >
                            <span>
                              Buy: Rs
                              {effectiveCost(
                                med.purchasePrice,
                                med.buyingDiscount,
                              ).toFixed(2)}{" "}
                              &middot; Price: Rs{unitPrice.toFixed(2)} / unit &middot; Available: {med.quantity}
                            </span>
                            <span className="font-mono">
                              {discountAmount > 0 ? (
                                <span>
                                  <span className="line-through mr-1 opacity-70">
                                    Rs{(qty * unitPrice).toFixed(2)}
                                  </span>
                                  <span
                                    className="font-semibold"
                                    style={{ color: palette.mintDeep }}
                                  >
                                    Rs{totalPrice.toFixed(2)} (-Rs{discountAmount.toFixed(2)})
                                  </span>
                                </span>
                              ) : (
                                <span>Total: Rs{totalPrice.toFixed(2)}</span>
                              )}
                            </span>
                          </div>
                        );
                      })()}
                  </div>

                  {/* Cart Table */}
                  {cartItems.length > 0 && (
                    <div className="mb-4">
                      <div
                        className="text-xs font-semibold mb-2"
                        style={{ color: palette.inkSoft }}
                      >
                        Cart ({cartItems.length} items)
                      </div>
                      <div className="space-y-2">
                        {cartItems.map((item) => (
                          <div
                            key={item.medicineId}
                            className="anim-row p-2.5 rounded-xl text-sm"
                            style={{
                              backgroundColor: theme.bg,
                              border: `1px solid ${theme.line}`,
                            }}
                          >
                            {/* Top row: Medicine info & Remove button */}
                            <div className="flex items-start justify-between gap-2 mb-1.5">
                              <div className="min-w-0 flex-1">
                                <div
                                  className="font-medium truncate"
                                  style={{ color: theme.ink }}
                                >
                                  {item.medicineName}
                                </div>
                                <div
                                  className="text-xs font-mono"
                                  style={{ color: theme.inkSoft }}
                                >
                                  Rs{item.unitPrice.toFixed(2)} / unit &middot; Batch: {item.batchNo}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  handleRemoveCartItem(item.medicineId)
                                }
                                className="p-1 rounded-full hover:opacity-80 transition-colors flex-shrink-0"
                                style={{
                                  backgroundColor: palette.redSoft,
                                  color: "var(--red-ink)",
                                }}
                                title="Remove item"
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>

                            {/* Controls row: Quantity stepper, Per-item discount, and Line Total */}
                            <div
                              className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t"
                              style={{ borderColor: theme.line }}
                            >
                              {/* Quantity stepper */}
                              <div className="flex items-center gap-1">
                                <span
                                  className="text-xs font-semibold mr-0.5"
                                  style={{ color: theme.inkSoft }}
                                >
                                  Qty:
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleUpdateCartItemQuantity(
                                      item.medicineId,
                                      item.quantity - 1,
                                    )
                                  }
                                  className="w-6 h-6 rounded flex items-center justify-center font-bold text-xs"
                                  style={{
                                    backgroundColor: theme.line,
                                    color: theme.ink,
                                  }}
                                  title="Decrease quantity"
                                >
                                  -
                                </button>
                                <input
                                  type="number"
                                  min="1"
                                  value={item.quantity}
                                  onChange={(e) =>
                                    handleUpdateCartItemQuantity(
                                      item.medicineId,
                                      parseInt(e.target.value) || 1,
                                    )
                                  }
                                  className="w-12 text-center text-xs font-mono font-semibold py-0.5 rounded outline-none"
                                  style={{
                                    backgroundColor: "var(--surface)",
                                    border: `1px solid ${theme.line}`,
                                    color: theme.ink,
                                  }}
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleUpdateCartItemQuantity(
                                      item.medicineId,
                                      item.quantity + 1,
                                    )
                                  }
                                  className="w-6 h-6 rounded flex items-center justify-center font-bold text-xs"
                                  style={{
                                    backgroundColor: theme.line,
                                    color: theme.ink,
                                  }}
                                  title="Increase quantity"
                                >
                                  +
                                </button>
                              </div>

                              {/* Per-item price: saved on blur or Enter; empty restores inventory price */}
                              <div className="flex items-center gap-1">
                                <span
                                  className="text-xs font-semibold"
                                  style={{ color: theme.inkSoft }}
                                >
                                  Price:
                                </span>
                                <input
                                  key={item.unitPrice}
                                  type="number"
                                  min="0"
                                  step="any"
                                  aria-label={`Price for ${item.medicineName}`}
                                  defaultValue={item.unitPrice}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") e.currentTarget.blur();
                                  }}
                                  onBlur={(e) => {
                                    const value = e.target.value;
                                    if (parseTypedPrice(value) === null) {
                                      const med = medicines.find(
                                        (m) => m.id === item.medicineId,
                                      );
                                      e.target.value = String(
                                        med?.sellingPrice ?? item.unitPrice,
                                      );
                                    }
                                    handleUpdateCartItemPrice(
                                      item.medicineId,
                                      value,
                                    );
                                  }}
                                  className="w-16 px-1.5 py-0.5 text-xs font-mono text-right rounded outline-none"
                                  style={{
                                    backgroundColor: "var(--surface)",
                                    border: `1px solid ${theme.line}`,
                                    color: theme.ink,
                                  }}
                                />
                              </div>

                              {/* Per-Item Discount */}
                              <div className="flex items-center gap-1">
                                <span
                                  className="text-xs font-semibold"
                                  style={{ color: theme.inkSoft }}
                                >
                                  Disc:
                                </span>
                                <div
                                  className="flex items-center rounded-lg overflow-hidden"
                                  style={{
                                    border: `1px solid ${theme.line}`,
                                    backgroundColor: "var(--surface)",
                                  }}
                                >
                                  <input
                                    type="number"
                                    min="0"
                                    value={item.discount ?? ""}
                                    placeholder="0"
                                    onChange={(e) => {
                                      const val =
                                        parseFloat(e.target.value) || 0;
                                      handleUpdateCartItemDiscount(
                                        item.medicineId,
                                        val,
                                        item.discountType || "percent",
                                      );
                                    }}
                                    className="w-12 px-1.5 py-0.5 text-xs font-mono outline-none text-right"
                                    style={{ color: theme.ink }}
                                  />
                                  <div className="flex items-center pl-0.5 pr-1">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleUpdateCartItemDiscount(
                                          item.medicineId,
                                          item.discount || 0,
                                          "percent",
                                        )
                                      }
                                      className="px-1 py-0.5 text-[10px] font-bold rounded-l"
                                      style={{
                                        backgroundColor:
                                          (item.discountType || "percent") ===
                                          "percent"
                                            ? palette.mintDeep
                                            : "transparent",
                                        color:
                                          (item.discountType || "percent") ===
                                          "percent"
                                            ? "var(--on-accent)"
                                            : theme.inkSoft,
                                      }}
                                    >
                                      %
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleUpdateCartItemDiscount(
                                          item.medicineId,
                                          item.discount || 0,
                                          "amount",
                                        )
                                      }
                                      className="px-1 py-0.5 text-[10px] font-bold rounded-r"
                                      style={{
                                        backgroundColor:
                                          item.discountType === "amount"
                                            ? palette.mintDeep
                                            : "transparent",
                                        color:
                                          item.discountType === "amount"
                                            ? "var(--on-accent)"
                                            : theme.inkSoft,
                                      }}
                                    >
                                      Rs
                                    </button>
                                  </div>
                                </div>
                              </div>

                              {/* Net Line Total */}
                              <div className="text-right ml-auto">
                                {item.discountAmount && item.discountAmount > 0 ? (
                                  <div>
                                    <span
                                      className="line-through text-[11px] font-mono block opacity-60"
                                      style={{ color: theme.inkSoft }}
                                    >
                                      Rs{(item.quantity * item.unitPrice).toFixed(2)}
                                    </span>
                                    <span
                                      className="font-mono font-bold text-sm block"
                                      style={{ color: palette.mintDeep }}
                                    >
                                      Rs{item.totalPrice.toFixed(2)}
                                    </span>
                                    <span
                                      className="text-[10px] font-mono block"
                                      style={{ color: palette.red }}
                                    >
                                      (-Rs{item.discountAmount.toFixed(2)})
                                    </span>
                                  </div>
                                ) : (
                                  <span
                                    className="font-mono font-bold text-sm"
                                    style={{ color: palette.mintDeep }}
                                  >
                                    Rs{item.totalPrice.toFixed(2)}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        ))}

                        {/* Cart Totals */}
                        <div className="space-y-1 pt-1">
                          <div
                            className="flex items-center justify-between px-2 text-sm"
                            style={{ color: theme.inkSoft }}
                          >
                            <span>Subtotal</span>
                            <span className="font-mono">
                              Rs{cartSubtotal.toFixed(2)}
                            </span>
                          </div>
                          {cartTotalDiscount > 0 && (
                            <div
                              className="flex items-center justify-between px-2 text-sm font-semibold"
                              style={{ color: palette.red }}
                            >
                              <span>Item Discounts</span>
                              <span className="font-mono">
                                -Rs{cartTotalDiscount.toFixed(2)}
                              </span>
                            </div>
                          )}
                          <div
                            className="flex items-center justify-between p-2 rounded-lg text-sm font-bold"
                            style={{
                              backgroundColor: palette.mint,
                              color: palette.mintDeeper,
                            }}
                          >
                            <span>Grand Total</span>
                            <span className="font-mono">
                              Rs{cartGrandTotal.toFixed(2)}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Customer Name + Complete Sale */}
                  <div className="space-y-3">
                    <Field
                      label="Customer Name"
                      value={cartCustomerName}
                      onChange={(v) => setCartCustomerName(v)}
                      placeholder="Walk-in Customer"
                    />

                    {cartError && (
                      <div
                        className="anim-banner text-sm px-3 py-2 rounded-xl"
                        style={{
                          backgroundColor: palette.redSoft,
                          color: "var(--red-ink)",
                        }}
                      >
                        {cartError}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={handleBulkSell}
                      disabled={processingSale || cartItems.length === 0}
                      className="w-full px-5 py-2.5 rounded-full text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
                      style={{
                        backgroundColor: palette.mintDeep,
                        color: "var(--on-accent)",
                      }}
                    >
                      {processingSale ? (
                        <>
                          <Loader2 size={16} className="animate-spin" />{" "}
                          Processing...
                        </>
                      ) : (
                        <>
                          <ShoppingCart size={16} /> Complete Sale (
                          {cartItems.length} items)
                        </>
                      )}
                    </button>
                  </div>
                </LabelCard>

                {/* ── Sales History & Returns ── */}
                <LabelCard>
                  <div className="flex items-center gap-2 mb-4">
                    <Receipt size={18} style={{ color: palette.mintDeep }} />
                    <h2 className="font-semibold font-space">{`Sales History`}</h2>
                    <button
                      onClick={() => {
                        fetchMedicines();
                        fetchSales();
                      }}
                      className="ml-auto p-1.5 rounded-full"
                      style={{
                        backgroundColor: theme.bg,
                        border: `1px solid ${theme.line}`,
                      }}
                      title="Refresh"
                    >
                      <RefreshCw size={14} />
                    </button>
                    {/* {sales.length > 0 && (
                      <button
                        onClick={handleClearAllSales}
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-semibold"
                        style={{
                          backgroundColor: palette.redSoft,
                          color: "var(--red-ink)",
                        }}
                        title="Clear all sales history"
                      >
                        <Trash2 size={12} />
                        Clear All
                      </button>
                    )} */}
                  </div>

                  {saleHistorySuccess && (
                    <div
                      className="anim-banner mb-3 px-3 py-2 rounded-xl text-sm"
                      style={{
                        backgroundColor: palette.mint,
                        color: palette.mintDeeper,
                      }}
                    >
                      {saleHistorySuccess}
                    </div>
                  )}
                  {sellError && (
                    <div
                      className="anim-banner mb-3 px-3 py-2 rounded-xl text-sm"
                      style={{
                        backgroundColor: palette.redSoft,
                        color: "var(--red-ink)",
                      }}
                    >
                      {sellError}
                    </div>
                  )}
                  {saleHistoryError && (
                    <div
                      className="anim-banner mb-3 px-3 py-2 rounded-xl text-sm"
                      style={{
                        backgroundColor: palette.redSoft,
                        color: "var(--red-ink)",
                      }}
                    >
                      {saleHistoryError}
                    </div>
                  )}

                  <div className="flex flex-col gap-2 mb-4">
                    <div
                      className="flex items-center gap-2 px-3 py-2 rounded-full"
                      style={{
                        backgroundColor: theme.bg,
                        border: `1px solid ${theme.line}`,
                      }}
                    >
                      <Search size={15} style={{ color: theme.inkSoft }} />
                      <input
                        value={customerSearch}
                        onChange={(e) => setCustomerSearch(e.target.value)}
                        placeholder="Search by customer name..."
                        className="bg-transparent outline-none text-sm flex-1"
                        style={{ color: theme.ink }}
                      />
                      {customerSearch && (
                        <button
                          onClick={() => setCustomerSearch("")}
                          className="p-0.5 rounded-full"
                          style={{ color: theme.inkSoft }}
                        >
                          <X size={14} />
                        </button>
                      )}
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="date"
                        value={saleFromDate}
                        onChange={(e) => setSaleFromDate(e.target.value)}
                        className="px-3 py-2 rounded-full text-sm outline-none"
                        style={{
                          backgroundColor: theme.bg,
                          border: `1px solid ${theme.line}`,
                          color: theme.ink,
                        }}
                      />
                      <input
                        type="date"
                        value={saleToDate}
                        onChange={(e) => setSaleToDate(e.target.value)}
                        className="px-3 py-2 rounded-full text-sm outline-none"
                        style={{
                          backgroundColor: theme.bg,
                          border: `1px solid ${theme.line}`,
                          color: theme.ink,
                        }}
                      />
                      {(saleFromDate || saleToDate || customerSearch) && (
                        <button
                          onClick={() => {
                            setCustomerSearch("");
                            setSaleFromDate("");
                            setSaleToDate("");
                          }}
                          className="px-3 py-2 rounded-full text-sm font-semibold"
                          style={{
                            backgroundColor: palette.amberSoft,
                            color: "var(--amber-ink)",
                          }}
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>

                  {(() => {
                    const filteredSales = sales.filter((s) => {
                      const matchesCustomer =
                        !customerSearch.trim() ||
                        s.customerName
                          .toLowerCase()
                          .includes(customerSearch.toLowerCase());
                      const saleDate = new Date(s.date);
                      const from = saleFromDate
                        ? new Date(`${saleFromDate}T00:00:00`)
                        : null;
                      const to = saleToDate
                        ? new Date(`${saleToDate}T23:59:59`)
                        : null;
                      const matchesRange =
                        (!from || saleDate >= from) && (!to || saleDate <= to);
                      return matchesCustomer && matchesRange;
                    });

                    return filteredSales.length === 0 ? (
                      <div className="text-center py-8">
                        <ShoppingCart
                          size={32}
                          className="mx-auto mb-2"
                          style={{ color: theme.inkSoft }}
                        />
                        <p className="text-sm" style={{ color: theme.inkSoft }}>
                          {customerSearch
                            ? "No sales match this customer."
                            : "No sales recorded yet."}
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-3 max-h-96 overflow-y-auto op-scroll pr-1">
                        {filteredSales.map((sale) => {
                          const returned = sale.returnedQuantity || 0;
                          const canReturn = sale.quantitySold - returned > 0;
                          const items =
                            sale.items && sale.items.length > 0
                              ? sale.items
                              : null;
                          return (
                            <div
                              key={sale.id}
                              className="anim-row p-3 rounded-xl text-sm"
                              style={{
                                backgroundColor: theme.bg,
                                border: `1px solid ${theme.line}`,
                              }}
                            >
                              {/* Items summary */}
                              <div className="flex items-center justify-between mb-1">
                                <span className="font-medium">
                                  {items
                                    ? `${items.length} items`
                                    : sale.medicineName}
                                </span>
                                <span
                                  className="font-mono text-xs"
                                  style={{ color: theme.inkSoft }}
                                >
                                  {new Date(sale.date).toLocaleTimeString()}
                                </span>
                              </div>

                              {items ? (
                                <div className="space-y-1 mb-1">
                                  {items.map((item, idx) => (
                                    <div
                                      key={idx}
                                      className="flex justify-between text-xs"
                                      style={{ color: theme.inkSoft }}
                                    >
                                      <span>
                                        {item.medicineName} × {item.quantity}
                                        {item.discountAmount &&
                                        item.discountAmount > 0 ? (
                                          <span
                                            style={{ color: palette.red }}
                                            className="ml-1"
                                          >
                                            (-{item.discount}
                                            {item.discountType === "amount"
                                              ? "Rs"
                                              : "%"}
                                            )
                                          </span>
                                        ) : null}
                                      </span>
                                      <span>Rs{item.totalPrice.toFixed(2)}</span>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <div className="flex items-center justify-between">
                                  <span style={{ color: theme.inkSoft }}>
                                    Qty: <strong>{sale.quantitySold}</strong> ×
                                    Rs{sale.unitPrice.toFixed(2)}
                                  </span>
                                </div>
                              )}

                              <div className="flex items-center justify-between mt-1">
                                <span
                                  className="text-xs"
                                  style={{ color: theme.inkSoft }}
                                >
                                  <span
                                    className="font-mono font-bold"
                                    style={{ color: palette.mintDeep }}
                                  >
                                    Total {formatRs(sale.totalPrice)}
                                  </span>
                                  <span className="ml-2">
                                    <User size={12} className="inline mr-1" />
                                    {sale.customerName}
                                  </span>
                                  {returned > 0 && (
                                    <span
                                      className="ml-2"
                                      style={{ color: palette.amber }}
                                    >
                                      (Returned: {returned})
                                    </span>
                                  )}
                                </span>
                                <div className="flex gap-1">
                                  <button
                                    onClick={() => {
                                      setLastSale(sale);
                                      setShowReceipt(true);
                                    }}
                                    className="p-1.5 rounded-full"
                                    style={{
                                      backgroundColor: palette.mint,
                                      color: palette.mintDeeper,
                                    }}
                                    title="View Receipt"
                                  >
                                    <Download size={12} />
                                  </button>
                                  {canReturn && (
                                    <button
                                      onClick={() =>
                                        setReturningSale(
                                          returningSale === sale.id
                                            ? null
                                            : sale.id,
                                        )
                                      }
                                      className="p-1.5 rounded-full"
                                      style={{
                                        backgroundColor: palette.amberSoft,
                                        color: "var(--amber-ink)",
                                      }}
                                      title="Return Item"
                                    >
                                      <RotateCcw size={12} />
                                    </button>
                                  )}
                                  <button
                                    onClick={() => {
                                      setConfirmDeleteSaleId(sale.id);
                                      setSaleHistoryError("");
                                      setSaleHistorySuccess("");
                                    }}
                                    className="p-1.5 rounded-full"
                                    style={{
                                      backgroundColor: palette.redSoft,
                                      color: "var(--red-ink)",
                                    }}
                                    title="Delete Sale Record"
                                    disabled={deletingSaleId === sale.id}
                                  >
                                    {deletingSaleId === sale.id ? (
                                      <Loader2
                                        size={12}
                                        className="animate-spin"
                                      />
                                    ) : (
                                      <Trash2 size={12} />
                                    )}
                                  </button>
                                </div>
                              </div>

                              {/* Return Input */}
                              {returningSale === sale.id && (
                                <div
                                  className="mt-2 pt-2 space-y-2"
                                  style={{
                                    borderTop: `1px solid ${theme.line}`,
                                  }}
                                >
                                  {/* For multi-item sales, show an item selector */}
                                  {items && items.length > 1 && (
                                    <div className="flex items-center gap-2">
                                      <label
                                        className="text-xs font-mono"
                                        style={{ color: palette.inkSoft }}
                                      >
                                        Select item:
                                      </label>
                                      <select
                                        value={returningMedicineId}
                                        onChange={(e) => {
                                          setReturningMedicineId(
                                            e.target.value,
                                          );
                                          setReturnQty("1");
                                        }}
                                        className="flex-1 px-2 py-1 rounded text-sm outline-none font-mono"
                                        style={{
                                          backgroundColor: theme.bg,
                                          border: `1px solid ${theme.line}`,
                                          color: theme.ink,
                                        }}
                                      >
                                        <option value="">-- Choose --</option>
                                        {items.map((item, idx) => {
                                          const itemReturned =
                                            item.returnedQuantity || 0;
                                          const itemMax =
                                            item.quantity - itemReturned;
                                          return itemMax > 0 ? (
                                            <option
                                              key={item.medicineId}
                                              value={item.medicineId}
                                            >
                                              {item.medicineName} (max {itemMax}
                                              )
                                            </option>
                                          ) : null;
                                        })}
                                      </select>
                                    </div>
                                  )}

                                  <div className="flex items-center gap-2">
                                    <MinusCircle
                                      size={14}
                                      style={{ color: palette.amber }}
                                    />
                                    <input
                                      type="number"
                                      min="1"
                                      max={
                                        items &&
                                        items.length > 1 &&
                                        returningMedicineId
                                          ? (items.find(
                                              (i) =>
                                                i.medicineId ===
                                                returningMedicineId,
                                            )?.quantity || 0) -
                                            (items.find(
                                              (i) =>
                                                i.medicineId ===
                                                returningMedicineId,
                                            )?.returnedQuantity || 0)
                                          : sale.quantitySold - returned
                                      }
                                      value={returnQty}
                                      onChange={(e) =>
                                        setReturnQty(e.target.value)
                                      }
                                      className="w-16 px-2 py-1 rounded text-sm outline-none font-mono"
                                      style={{
                                        backgroundColor: theme.bg,
                                        border: `1px solid ${theme.line}`,
                                        color: theme.ink,
                                      }}
                                    />
                                    <span
                                      className="text-xs"
                                      style={{ color: theme.inkSoft }}
                                    >
                                      (max{" "}
                                      {items &&
                                      items.length > 1 &&
                                      returningMedicineId
                                        ? (items.find(
                                            (i) =>
                                              i.medicineId ===
                                              returningMedicineId,
                                          )?.quantity || 0) -
                                          (items.find(
                                            (i) =>
                                              i.medicineId ===
                                              returningMedicineId,
                                          )?.returnedQuantity || 0)
                                        : sale.quantitySold - returned}
                                      )
                                    </span>
                                    <button
                                      onClick={() => {
                                        const medId =
                                          items && items.length > 1
                                            ? returningMedicineId
                                            : undefined;
                                        if (
                                          items &&
                                          items.length > 1 &&
                                          !medId
                                        ) {
                                          setSellError(
                                            "Please select an item to return.",
                                          );
                                          return;
                                        }
                                        handleReturn(sale.id, medId);
                                      }}
                                      disabled={processingSale}
                                      className="ml-auto px-3 py-1 rounded-full text-xs font-semibold disabled:opacity-60"
                                      style={{
                                        backgroundColor: palette.mintDeep,
                                        color: "var(--on-accent)",
                                      }}
                                    >
                                      {processingSale ? "..." : "Return"}
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </LabelCard>
              </div>
            )}

            {/* Receipt Modal */}
            {showReceipt && lastSale && (
              <div
                className="anim-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
                onClick={() => setShowReceipt(false)}
              >
                <div
                  className="anim-modal rounded-2xl p-6 max-w-sm w-full max-h-[90vh] overflow-y-auto op-scroll"
                  style={{
                    backgroundColor: "var(--surface)",
                    border: `1px solid ${palette.line}`,
                  }}
                  onClick={(e) => e.stopPropagation()}
                >
                  {/* Receipt Content */}
                  <div id="receipt-content" className="text-center">
                    <div className="mb-3">
                      {/* eslint-disable-next-line @next/next/no-img-element -- plain file so it works offline */}
                      <img
                        src="/logo.png"
                        alt=""
                        width={56}
                        height={79}
                        className="mx-auto mb-2 h-[72px] w-auto"
                      />
                      <div className="flex items-center justify-center gap-2 mb-1">
                        <span
                          className="font-bold font-space text-lg"
                          style={{ color: palette.ink }}
                        >
                          Brothers Pharmacy
                        </span>
                      </div>
                      <div className="text-xs font-mono" style={{ color: palette.ink }}>
                        {RECEIPT_CONTACT}
                      </div>
                      <div
                        className="h-px my-3"
                        style={{ backgroundColor: palette.line }}
                      />
                    </div>

                    {(() => {
                      const r = receiptLines(lastSale);
                      const d = new Date(lastSale.date);
                      const fields: [string, string][] = [
                        ["Customer", lastSale.customerName || "Walk-in Customer"],
                        ["Invoice No.", r.invoiceNo],
                        ["Invoice Date", d.toLocaleDateString("en-GB")],
                        [
                          "Time",
                          d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }),
                        ],
                      ];
                      const fmt = (n: number) => n.toFixed(2);
                      return (
                        <>
                          <div className="mb-2 space-y-0.5 text-left font-mono text-xs">
                            {fields.map(([label, value]) => (
                              <div key={label} className="flex gap-1">
                                <span className="w-24 shrink-0" style={{ color: palette.inkSoft }}>
                                  {label}
                                </span>
                                <span style={{ color: palette.inkSoft }}>:</span>
                                <span className="min-w-0 break-words font-semibold" style={{ color: theme.ink }}>
                                  {value}
                                </span>
                              </div>
                            ))}
                          </div>
                          <div className="my-2 border-t-4 border-double" style={{ borderColor: palette.ink }} />
                          <table className="mb-2 w-full table-fixed font-mono text-xs">
                            <colgroup>
                              <col className="w-8" />
                              <col />
                              <col className="w-14" />
                              <col className="w-10" />
                              <col className="w-16" />
                            </colgroup>
                            <thead>
                              <tr
                                className="border-b border-dashed text-[11px] font-semibold"
                                style={{ color: palette.inkSoft, borderColor: palette.line }}
                              >
                                <th className="pb-1 text-left">Qty</th>
                                <th className="pb-1 text-left">Product Name</th>
                                <th className="pb-1 text-right">Price</th>
                                <th className="pb-1 text-right">Dis%</th>
                                <th className="pb-1 text-right">Amount</th>
                              </tr>
                            </thead>
                            <tbody>
                              {r.lines.map((l, idx) => (
                                <tr key={idx} className="align-top" style={{ color: theme.ink }}>
                                  <td className="py-1 text-left">{l.qty}</td>
                                  <td className="break-words py-1 pr-1 text-left font-semibold">{l.name}</td>
                                  <td className="py-1 text-right">{fmt(l.price)}</td>
                                  <td
                                    className="py-1 text-right"
                                    style={{ color: l.discPct > 0 ? palette.red : undefined }}
                                  >
                                    {fmt(l.discPct)}
                                  </td>
                                  <td className="py-1 text-right">{fmt(l.amount)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          <div className="my-2 border-t-2" style={{ borderColor: palette.ink }} />
                          <div className="flex justify-between items-center mb-2">
                            <span className="font-mono text-xs" style={{ color: palette.inkSoft }}>
                              Gross Amount
                            </span>
                            <span className="font-mono">Rs{fmt(r.gross)}</span>
                          </div>
                          {r.discount > 0 && (
                            <div className="flex justify-between items-center mb-2">
                              <span className="font-mono text-xs" style={{ color: palette.red }}>
                                Discount
                              </span>
                              <span className="font-mono" style={{ color: palette.red }}>
                                -Rs{fmt(r.discount)}
                              </span>
                            </div>
                          )}
                          <div
                            className="flex justify-between items-center mb-3 pt-1 border-t border-dashed"
                            style={{ borderColor: palette.line }}
                          >
                            <span className="font-bold font-space">Net Total</span>
                            <span className="font-bold font-space text-xl" style={{ color: palette.mintDeep }}>
                              Rs{fmt(r.total)}
                            </span>
                          </div>
                        </>
                      );
                    })()}
                    <div
                      className="text-xs mb-4"
                      style={{ color: palette.inkSoft }}
                    >
                      Thank you for your purchase!
                    </div>
                  </div>

                  {/* Paper width for the thermal printer */}
                  <div className="flex items-center justify-between gap-3 mb-3">
                    <span
                      id="paper-size-label"
                      className="text-xs font-semibold"
                      style={{ color: palette.inkSoft }}
                    >
                      Paper size
                    </span>
                    <div
                      role="radiogroup"
                      aria-labelledby="paper-size-label"
                      className="relative grid grid-cols-2 p-1 rounded-full"
                      style={{ backgroundColor: theme.bg, border: `1px solid ${theme.line}` }}
                    >
                      <span
                        aria-hidden
                        className="absolute top-1 bottom-1 left-1 rounded-full"
                        style={{
                          width: "calc(50% - 4px)",
                          backgroundColor: palette.mintDeep,
                          transform: receiptPaper === 80 ? "translateX(100%)" : "none",
                          transition: "transform 0.35s var(--ease-spring)",
                        }}
                      />
                      {([58, 80] as const).map((size) => (
                        <button
                          key={size}
                          type="button"
                          role="radio"
                          aria-checked={receiptPaper === size}
                          onClick={() => {
                            setReceiptPaper(size);
                            savePaperSize(size);
                          }}
                          className="relative z-[1] px-4 h-8 rounded-full text-xs font-semibold font-mono"
                          style={{
                            color: receiptPaper === size ? "var(--on-accent)" : theme.ink,
                          }}
                        >
                          {size} mm
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex gap-3">
                    <button
                      onClick={() => {
                        printReceipt(lastSale, receiptPaper);
                      }}
                      className="flex-1 px-4 py-2 rounded-full text-sm font-semibold flex items-center justify-center gap-2"
                      style={{
                        backgroundColor: palette.mintDeep,
                        color: "var(--on-accent)",
                      }}
                    >
                      <Printer size={14} />
                      Print receipt
                    </button>
                    <button
                      onClick={() => setShowReceipt(false)}
                      className="px-4 py-2 rounded-full text-sm font-semibold"
                      style={{
                        backgroundColor: theme.bg,
                        border: `1px solid ${theme.line}`,
                        color: theme.ink,
                      }}
                    >
                      Close
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Delete Sale Confirmation Modal */}
            {/* Delete Medicine Confirmation Modal (dashboard expiry list + inventory table) */}
            {medicineToDelete && (
              <div
                className="anim-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
                onClick={() => !deletingMedicine && setMedicineToDelete(null)}
              >
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="delete-medicine-title"
                  className="anim-modal rounded-2xl p-6 max-w-sm w-full"
                  style={{
                    backgroundColor: "var(--surface)",
                    border: `1px solid ${palette.line}`,
                  }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center gap-2 mb-3">
                    <Trash2 size={18} style={{ color: palette.red }} />
                    <h3
                      id="delete-medicine-title"
                      className="font-bold font-space"
                      style={{ color: palette.ink }}
                    >
                      Delete {medicineToDelete.name}?
                    </h3>
                  </div>
                  <div
                    className="rounded-xl px-3 py-2 mb-3 text-sm font-mono"
                    style={{ backgroundColor: theme.bg, color: palette.ink }}
                  >
                    {medicineToDelete.batchNo && medicineToDelete.batchNo !== "N/A" && (
                      <div>Batch {medicineToDelete.batchNo}</div>
                    )}
                    {medicineToDelete.expiryDate && (
                      <div>Expiry {medicineToDelete.expiryDate}</div>
                    )}
                    <div>{medicineToDelete.quantity} in stock</div>
                  </div>
                  <p className="text-sm mb-4" style={{ color: palette.inkSoft }}>
                    This removes it from your inventory and can&apos;t be undone. Its past
                    sales stay in history but no longer count in the dashboard totals.
                  </p>
                  <div className="flex gap-3">
                    <button
                      onClick={() => setMedicineToDelete(null)}
                      disabled={deletingMedicine}
                      className="flex-1 px-4 py-2 rounded-full text-sm font-semibold disabled:opacity-60"
                      style={{
                        backgroundColor: theme.bg,
                        border: `1px solid ${theme.line}`,
                        color: theme.ink,
                      }}
                      autoFocus
                    >
                      Cancel
                    </button>
                    <button
                      onClick={confirmDeleteMedicine}
                      disabled={deletingMedicine}
                      className="flex-1 px-4 py-2 rounded-full text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
                      style={{ backgroundColor: palette.red, color: "var(--on-accent)" }}
                    >
                      {deletingMedicine ? (
                        <>
                          <Loader2 size={14} className="animate-spin" /> Deleting…
                        </>
                      ) : (
                        <>Delete medicine</>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {confirmDeleteSaleId && (
              <div
                className="anim-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
                onClick={() => setConfirmDeleteSaleId(null)}
              >
                <div
                  className="anim-modal rounded-2xl p-6 max-w-sm w-full max-h-[90vh] overflow-y-auto op-scroll"
                  style={{
                    backgroundColor: "var(--surface)",
                    border: `1px solid ${palette.line}`,
                  }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center gap-2 mb-3">
                    <Trash2 size={18} style={{ color: palette.red }} />
                    <h3
                      className="font-bold font-space"
                      style={{ color: palette.ink }}
                    >
                      Delete Sale Record
                    </h3>
                  </div>
                  <p
                    className="text-sm mb-4"
                    style={{ color: palette.inkSoft }}
                  >
                    Are you sure you want to delete this sale record? This
                    action cannot be undone.
                  </p>
                  <div className="flex gap-3">
                    <button
                      onClick={() => setConfirmDeleteSaleId(null)}
                      className="flex-1 px-4 py-2 rounded-full text-sm font-semibold"
                      style={{
                        backgroundColor: theme.bg,
                        border: `1px solid ${theme.line}`,
                        color: theme.ink,
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      onClick={() => handleDeleteSale(confirmDeleteSaleId)}
                      disabled={deletingSaleId === confirmDeleteSaleId}
                      className="flex-1 px-4 py-2 rounded-full text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
                      style={{ backgroundColor: palette.red, color: "var(--on-accent)" }}
                    >
                      {deletingSaleId === confirmDeleteSaleId ? (
                        <>
                          <Loader2 size={14} className="animate-spin" />{" "}
                          Deleting...
                        </>
                      ) : (
                        <>Delete</>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Clear All Sales Confirmation Modal */}
            {clearAllConfirm && (
              <div
                className="anim-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
                onClick={() => setClearAllConfirm(false)}
              >
                <div
                  className="anim-modal rounded-2xl p-6 max-w-sm w-full max-h-[90vh] overflow-y-auto op-scroll"
                  style={{
                    backgroundColor: "var(--surface)",
                    border: `1px solid ${palette.line}`,
                  }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center gap-2 mb-3">
                    <AlertTriangle size={18} style={{ color: palette.red }} />
                    <h3
                      className="font-bold font-space"
                      style={{ color: palette.ink }}
                    >
                      Clear All Sales History
                    </h3>
                  </div>
                  <p
                    className="text-sm mb-4"
                    style={{ color: palette.inkSoft }}
                  >
                    Are you sure you want to delete <strong>all</strong> sales
                    records ({sales.length} transactions)? This action cannot be
                    undone.
                  </p>
                  <div className="flex gap-3">
                    <button
                      onClick={() => setClearAllConfirm(false)}
                      className="flex-1 px-4 py-2 rounded-full text-sm font-semibold"
                      style={{
                        backgroundColor: theme.bg,
                        border: `1px solid ${theme.line}`,
                        color: theme.ink,
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      onClick={confirmClearAllSales}
                      className="flex-1 px-4 py-2 rounded-full text-sm font-semibold flex items-center justify-center gap-2"
                      style={{ backgroundColor: palette.red, color: "var(--on-accent)" }}
                    >
                      <Trash2 size={14} />
                      Clear All
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Camera Barcode & QR Scanner Modal */}
            <CameraScannerModal
              isOpen={scannerOpen}
              onClose={() => {
                setScannerOpen(false);
                setScanFeedback(null);
              }}
              onScanSuccess={handleScanMedicine}
              title={
                scannerContext === "draft"
                  ? "Scan Medicine Barcode"
                  : "Scan to Add to Cart"
              }
              subtitle={
                scannerContext === "draft"
                  ? "Align the barcode on the medicine package within the box"
                  : "Align any medicine barcode or QR code to immediately add to cart"
              }
              continuousMode={
                scannerContext === "cart" ? continuousScanMode : false
              }
              onToggleContinuousMode={
                scannerContext === "cart" ? setContinuousScanMode : undefined
              }
              recentScanFeedback={scanFeedback}
            />
          </main>
        </div>
      </div>

      {/* Bottom tab bar (phones) */}
      <nav className="tabbar md:hidden" aria-label="Main">
        <div className="relative grid grid-cols-4">
          <span
            className="tab-capsule"
            style={{ width: "25%", transform: `translateX(${activeNavIndex * 100}%)` }}
            aria-hidden
          />
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = page === item.key;
            return (
              <button
                key={item.key}
                onClick={() => goTo(item.key)}
                aria-current={active ? "page" : undefined}
                className="relative z-[1] flex flex-col items-center justify-center gap-0.5 h-14 rounded-full text-[11px] font-semibold"
                style={{ color: active ? "var(--on-accent)" : "var(--rail-ink)" }}
              >
                <Icon size={20} />
                {item.short}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

/** In a data-entry form, Enter moves to the next field instead of submitting.
 *  Enter on the last field submits, so the whole form can be filled from the
 *  keyboard (or a handheld barcode scanner, which sends Enter after a scan). */
function focusNextFieldOnEnter(e: React.KeyboardEvent<HTMLFormElement>) {
  if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
  const target = e.target;
  if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
  e.preventDefault();

  const fields = Array.from(
    e.currentTarget.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select"),
  ).filter((el) => !el.disabled && el.type !== "hidden" && el.offsetParent !== null);
  const next = fields[fields.indexOf(target) + 1];

  if (!next) {
    e.currentTarget.requestSubmit();
    return;
  }
  next.focus();
  if (next instanceof HTMLInputElement && next.type !== "date") {
    try {
      next.select();
    } catch {
      /* some input types don't support selection */
    }
  }
}

// ─── Thermal receipt (58 mm / 80 mm) ────────────────────────────────────────
//
// Small "token" printers use 58 mm paper with about 48 mm of printable width
// (384 dots at 203 dpi, ~32 characters a line); 80 mm printers print about
// 72 mm (576 dots, ~48 characters). Light greys and thin type print faintly on
// thermal paper, so everything is solid black and bold.
//
// 58 mm lists each item as "1. NAME" with its qty x rate line underneath;
// 80 mm is wide enough for a proper # / Item / Qty / Rate / Amount table.

type PaperSize = 58 | 80;

const PAPER: Record<
  PaperSize,
  { printMm: number; font: number; small: number; shop: number; total: number; logoMm: number }
> = {
  58: { printMm: 48, font: 11.5, small: 10.5, shop: 15, total: 14, logoMm: 18 },
  80: { printMm: 72, font: 12.5, small: 11, shop: 19, total: 17, logoMm: 24 },
};

const RECEIPT_CONTACT = "+92 311 9694382";
const PAPER_STORAGE_KEY = "brx-receipt-paper";

function loadPaperSize(): PaperSize {
  if (typeof window === "undefined") return 58;
  try {
    return localStorage.getItem(PAPER_STORAGE_KEY) === "80" ? 80 : 58;
  } catch {
    return 58;
  }
}

function savePaperSize(size: PaperSize) {
  try {
    localStorage.setItem(PAPER_STORAGE_KEY, String(size));
  } catch {
    /* private mode */
  }
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const money = (n: number) =>
  (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

type ReceiptLine = {
  name: string;
  qty: number;
  price: number;
  /** Effective discount on this line, as a percent of qty x price. */
  discPct: number;
  /** Line amount after the line's own discount. */
  amount: number;
};

/** Normalises a sale (multi-item or legacy single-item) into slip lines and
 *  totals. Amount is net of the item's discount; a legacy bill-level discount
 *  shows only in the totals. */
function receiptLines(sale: Sale) {
  const items: CartItem[] =
    sale.items && sale.items.length > 0
      ? sale.items
      : [
          {
            medicineId: sale.medicineId,
            medicineName: sale.medicineName,
            batchNo: sale.batchNo,
            quantity: sale.quantitySold,
            unitPrice: sale.unitPrice,
            totalPrice: sale.totalPrice,
          },
        ];
  const lines: ReceiptLine[] = items.map((item) => {
    const qty = Number(item.quantity) || 0;
    const price = Number(item.unitPrice) || 0;
    const gross = qty * price;
    const discAmt = Number(item.discountAmount) || 0;
    const discPct =
      discAmt > 0
        ? item.discountType === "amount"
          ? gross > 0
            ? (discAmt / gross) * 100
            : 0
          : Number(item.discount) || 0
        : 0;
    const amount = Number.isFinite(item.totalPrice) ? item.totalPrice : Math.max(gross - discAmt, 0);
    return { name: item.medicineName, qty, price, discPct, amount };
  });
  const gross = lines.reduce((sum, l) => sum + l.qty * l.price, 0);
  const discount =
    sale.discountAmount && sale.discountAmount > 0
      ? sale.discountAmount
      : items.reduce((sum, i) => sum + (i.discountAmount || 0), 0);
  const total = sale.totalPrice ?? Math.max(gross - discount, 0);
  const totalQty = lines.reduce((sum, l) => sum + l.qty, 0);
  const invoiceNo = sale.id.slice(-6).toUpperCase();
  return { lines, gross, discount, total, totalQty, invoiceNo };
}

function buildReceiptHtml(sale: Sale, paper: PaperSize = 58): string {
  const spec = PAPER[paper];
  const { lines, gross, discount, total, totalQty, invoiceNo } = receiptLines(sale);
  const date = new Date(sale.date);
  // Absolute URL: the print frame is about:blank and has no base URL of its own.
  const logoUrl = `${window.location.origin}/logo-print.png`;

  const row = (left: string, right: string, cls = "") =>
    `<div class="row ${cls}"><span>${left}</span><span>${right}</span></div>`;
  const field = (label: string, value: string) =>
    `<div class="field"><span class="lbl">${label}</span><span class="sep">:</span><span class="val">${value}</span></div>`;

  // 58 mm (~26 chars) is too narrow for five columns in one line, so each item
  // takes two: Qty + Product Name, then Price / Dis% / Amount under it.
  // 80 mm fits all five on one line; long names wrap inside their column.
  const table =
    paper === 58
      ? `<table class="items">
        <colgroup><col class="c-qty" /><col /><col class="c-dis" /><col class="c-amt" /></colgroup>
        <thead>
          <tr><th class="l">Qty</th><th class="l" colspan="3">Product Name</th></tr>
          <tr class="sub"><th></th><th>Price</th><th>Dis%</th><th>Amount</th></tr>
        </thead>
        <tbody>${lines
          .map(
            (l) => `<tr class="it"><td class="l">${l.qty}</td><td class="l" colspan="3">${escapeHtml(l.name)}</td></tr>
          <tr class="nums"><td></td><td>${money(l.price)}</td><td>${money(l.discPct)}</td><td>${money(l.amount)}</td></tr>`,
          )
          .join("")}</tbody>
      </table>`
      : `<table class="items">
        <colgroup><col class="c-qty" /><col /><col class="c-price" /><col class="c-dis" /><col class="c-amt" /></colgroup>
        <thead><tr><th class="l">Qty</th><th class="l">Product Name</th><th>Price</th><th>Dis%</th><th>Amount</th></tr></thead>
        <tbody>${lines
          .map(
            (l) => `<tr class="it">
            <td class="l">${l.qty}</td>
            <td class="l">${escapeHtml(l.name)}</td>
            <td>${money(l.price)}</td>
            <td>${money(l.discPct)}</td>
            <td>${money(l.amount)}</td>
          </tr>`,
          )
          .join("")}</tbody>
      </table>`;

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>Invoice ${escapeHtml(invoiceNo)}</title>
<style>
  @page { size: ${paper}mm auto; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; }
  body {
    width: ${paper}mm;
    font-family: "Courier New", Courier, monospace;
    font-size: ${spec.font}px;
    line-height: 1.3;
    color: #000;
    font-weight: 700;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .receipt { width: ${spec.printMm}mm; margin: 0 auto; padding: 2mm 0 4mm; }
  .center { text-align: center; }
  .shop { font-size: ${spec.shop}px; letter-spacing: 0.5px; }
  .muted { font-size: ${spec.small}px; }
  .rule { border-top: 1px dashed #000; margin: 5px 0; }
  .rule.solid { border-top-style: solid; }
  .rule.thick { border-top: 2px solid #000; }
  .rule.double { border-top: 4px double #000; }
  .row { display: flex; justify-content: space-between; gap: 6px; }
  .row span:first-child { min-width: 0; overflow-wrap: anywhere; }
  .row span:last-child { white-space: nowrap; text-align: right; }
  .field { display: flex; gap: 4px; }
  .field .lbl { flex-shrink: 0; width: ${paper === 58 ? "9ch" : "13ch"}; white-space: nowrap; }
  .field .sep { flex-shrink: 0; }
  .field .val { min-width: 0; overflow-wrap: anywhere; }
  .total { font-size: ${spec.total}px; margin-top: 2px; }
  .feed { height: 8mm; }
  .logo { display: block; width: ${spec.logoMm}mm; height: auto; margin: 0 auto 2mm; }
  table.items { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: ${spec.small}px; }
  table.items th, table.items td { padding: 1px 0 1px 3px; text-align: right; vertical-align: top; overflow-wrap: anywhere; }
  table.items th:first-child, table.items td:first-child { padding-left: 0; }
  table.items .l { text-align: left; }
  table.items thead th { white-space: nowrap; overflow: visible; }
  table.items thead tr:last-child th { border-bottom: 1px dashed #000; padding-bottom: 3px; }
  table.items tbody tr.it td { padding-top: 4px; }
  table.items tbody tr.nums td { padding-top: 0; }
  .c-qty { width: ${paper === 58 ? "3.5ch" : "4ch"}; }
  .c-price { width: 8.5ch; }
  .c-dis { width: 6.5ch; }
  .c-amt { width: 9.5ch; }
</style>
</head>
<body>
  <div class="receipt">
    <div class="center"><img class="logo" src="${logoUrl}" alt="" /></div>
    <div class="center shop">BROTHERS PHARMACY</div>
    <div class="center">Ph: ${escapeHtml(RECEIPT_CONTACT)}</div>
    <div class="rule thick"></div>
    ${field("Customer", escapeHtml(sale.customerName || "Walk-in Customer"))}
    ${field(paper === 58 ? "Inv No." : "Invoice No.", escapeHtml(invoiceNo))}
    ${field(paper === 58 ? "Inv Date" : "Invoice Date", date.toLocaleDateString("en-GB"))}
    ${field("Time", date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }))}
    <div class="rule double"></div>
    ${table}
    <div class="rule thick"></div>
    ${row("Gross Amount", money(gross))}
    ${discount > 0 ? row("Discount", `-${money(discount)}`) : ""}
    <div class="rule solid"></div>
    ${row("NET TOTAL Rs", money(total), "total")}
    <div class="rule"></div>
    ${row(`Items: ${lines.length}`, `Qty: ${totalQty}`, "muted")}
    <div class="rule"></div>
    <div class="center">Thank you for your purchase!</div>
    <div class="center muted">Get well soon</div>
    <div class="feed"></div>
  </div>
</body>
</html>`;
}

/** Resolves once every image in the document has loaded (or failed), so the
 *  logo is never missing from a printed slip. Gives up after 3 s. */
function whenImagesLoaded(doc: Document): Promise<void> {
  const pending = Array.from(doc.images).filter((img) => !img.complete);
  const loaded = Promise.all(
    pending.map(
      (img) =>
        new Promise<void>((resolve) => {
          img.addEventListener("load", () => resolve(), { once: true });
          img.addEventListener("error", () => resolve(), { once: true });
        }),
    ),
  );
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, 3000));
  return Promise.race([loaded.then(() => undefined), timeout]).then(
    () => new Promise((resolve) => setTimeout(resolve, 100)),
  );
}

/** Prints the receipt through a hidden iframe so it works inside the installed
 *  app (where pop-ups are blocked). iOS prints iframes unreliably, so it gets a
 *  new window instead. */
function printReceipt(sale: Sale, paper: PaperSize = 58) {
  const html = buildReceiptHtml(sale, paper);
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);

  if (isIOS) {
    const win = window.open("", "_blank", "width=360,height=640");
    if (!win) return;
    win.document.open();
    win.document.write(html);
    win.document.close();
    win.onafterprint = () => win.close();
    whenImagesLoaded(win.document).then(() => {
      win.focus();
      win.print();
    });
    return;
  }

  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText =
    "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  if (!doc || !win) {
    frame.remove();
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();
  const cleanup = () => setTimeout(() => frame.remove(), 500);
  win.onafterprint = cleanup;
  whenImagesLoaded(doc).then(() => {
    win.focus();
    win.print();
    // Some browsers never fire afterprint; don't leave the frame behind.
    setTimeout(cleanup, 60_000);
  });
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  mono = false,
  placeholder = "",
  required = false,
  actionButton,
  enterKeyHint,
}: {
  label: string;
  value: string | number;
  onChange: (v: string) => void;
  type?: string;
  mono?: boolean;
  placeholder?: string;
  required?: boolean;
  actionButton?: React.ReactNode;
  enterKeyHint?: React.InputHTMLAttributes<HTMLInputElement>["enterKeyHint"];
}) {
  const id = React.useId();
  return (
    <div>
      <div className="flex items-center justify-between">
        <label
          htmlFor={id}
          className="text-xs font-semibold flex items-center gap-1.5"
          style={{ color: "var(--ink-soft)" }}
        >
          <span>{label}</span>
          {required ? (
            <span
              className="text-[10px] px-1.5 py-px rounded-full font-semibold"
              style={{ color: "var(--red-ink)", backgroundColor: "var(--red-soft)" }}
            >
              Required
            </span>
          ) : (
            <span className="text-[11px] font-normal opacity-70">optional</span>
          )}
        </label>
        {actionButton}
      </div>
      <input
        id={id}
        type={type}
        value={value}
        placeholder={placeholder}
        required={required}
        enterKeyHint={enterKeyHint}
        inputMode={type === "number" ? "decimal" : undefined}
        onChange={(e) => onChange(e.target.value)}
        className={`w-full mt-1.5 px-3 h-11 rounded-xl text-sm outline-none ${mono ? "font-mono" : ""}`}
        style={{
          backgroundColor: "var(--surface-2)",
          border: "1px solid var(--line)",
          color: "var(--ink)",
        }}
      />
    </div>
  );
}

import { useState, useMemo, useEffect } from 'react';
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import api from '@/api/axios';
import { useAuthStore } from '@/store/auth';
import { ProductionModal } from '@/pages/ProductionModal';
import { ReturnModal } from '@/pages/ReturnModal';


type MovementType = 'IN' | 'OUT' | 'TRANSFER' | 'PRODUCTION' | 'ADJUSTMENT';
type WarehouseType = 'RAW_MATERIAL' | 'IN_PRODUCTION' | 'FINISHED_GOODS' | 'FRIDGE' | 'SUPPLIES';
type FormType = 'FORM_1' | 'FORM_2';

const VAT_RATE = 0.2;

const warehouseTypeLabel: Record<WarehouseType, string> = {
  RAW_MATERIAL: 'Сировина', IN_PRODUCTION: 'У виробництві',
  FINISHED_GOODS: 'Готова продукція', FRIDGE: 'Холодильник',
  SUPPLIES: 'Витратні матеріали',
};
const warehouseTypeIcon: Record<WarehouseType, string> = {
  RAW_MATERIAL: '🐟', IN_PRODUCTION: '⚙️', FINISHED_GOODS: '📦', FRIDGE: '❄️', SUPPLIES: '🧴',
};
const movementTypeLabel: Record<MovementType, string> = {
  IN: 'Надходження', OUT: 'Списання', TRANSFER: 'Переміщення',
  PRODUCTION: 'Виробництво', ADJUSTMENT: 'Ревізія',
};
// Кольори складів: акцентна смуга, світлий фон шапки, колір тексту, рамка
const warehouseTypeTheme: Record<WarehouseType, { dot: string; bar: string; soft: string; text: string; border: string }> = {
  RAW_MATERIAL:   { dot: 'bg-blue-500',    bar: 'border-t-blue-500',    soft: 'bg-blue-50',    text: 'text-blue-700',    border: 'border-blue-200' },
  IN_PRODUCTION:  { dot: 'bg-orange-500',  bar: 'border-t-orange-500',  soft: 'bg-orange-50',  text: 'text-orange-700',  border: 'border-orange-200' },
  FINISHED_GOODS: { dot: 'bg-emerald-500', bar: 'border-t-emerald-500', soft: 'bg-emerald-50', text: 'text-emerald-700', border: 'border-emerald-200' },
  FRIDGE:         { dot: 'bg-cyan-500',    bar: 'border-t-cyan-500',    soft: 'bg-cyan-50',    text: 'text-cyan-700',    border: 'border-cyan-200' },
  SUPPLIES:       { dot: 'bg-amber-500',   bar: 'border-t-amber-500',   soft: 'bg-amber-50',   text: 'text-amber-700',   border: 'border-amber-200' },
};
const defaultTheme = { dot: 'bg-gray-400', bar: 'border-t-gray-400', soft: 'bg-gray-50', text: 'text-gray-700', border: 'border-gray-200' };
const movementTypeDot: Record<MovementType, string> = {
  IN: 'bg-emerald-500', OUT: 'bg-red-500', TRANSFER: 'bg-blue-500',
  PRODUCTION: 'bg-violet-500', ADJUSTMENT: 'bg-amber-500',
};
const movementTypePill: Record<MovementType, string> = {
  IN: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  OUT: 'bg-red-50 text-red-700 border-red-200',
  TRANSFER: 'bg-blue-50 text-blue-700 border-blue-200',
  PRODUCTION: 'bg-violet-50 text-violet-700 border-violet-200',
  ADJUSTMENT: 'bg-amber-50 text-amber-700 border-amber-200',
};


// ─── EditStockItemModal ───────────────────────────────────────────────────────
function EditStockItemModal({ item, onClose, onSaved }: {
  item: any; onClose: () => void; onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const [supplierId, setSupplierId] = useState(item.supplierId || '');
  const [pricePerKg, setPricePerKg] = useState(item.pricePerKg ? String(Number(item.pricePerKg)) : '');
  const [arrivedAt, setArrivedAt] = useState(
    item.arrivedAt ? new Date(item.arrivedAt).toISOString().slice(0, 10) : '',
  );
  const [quantity, setQuantity] = useState(String(Number(item.quantity)));
  const [note, setNote] = useState(item.note || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const { data: suppliers = [] } = useQuery({
    queryKey: ['suppliers'],
    queryFn: () => api.get('/warehouses/suppliers').then((r) => r.data),
  });

  const priceNum = Number(pricePerKg) || 0;
  const qtyNum = Number(quantity) || 0;

  const handleSave = async () => {
    if (!quantity || Number(quantity) <= 0) return setError('Кількість має бути більше 0');
    setLoading(true); setError('');
    try {
      await api.patch(`/warehouses/stock-items/${item.id}`, {
        supplierId: supplierId || null,
        pricePerKg: pricePerKg ? Number(pricePerKg) : null,
        arrivedAt: arrivedAt || undefined,
        quantity: Number(quantity),
        note: note || null,
      });
      queryClient.invalidateQueries({ queryKey: ['stock'] });
      queryClient.invalidateQueries({ queryKey: ['incoming-movements'] });
      onSaved();
      onClose();
    } catch (e: any) {
      setError(e.response?.data?.message || 'Помилка збереження');
    } finally { setLoading(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[60] p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b flex items-center justify-between shrink-0">
          <div>
            <h2 className="font-bold text-gray-800">Редагування партії</h2>
            <p className="text-xs text-gray-400 mt-0.5">{item.product?.name}</p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-2xl leading-none">×</button>
        </div>
        <div className="p-5 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1.5">Постачальник</label>
            <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}
              className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
              <option value="">Без постачальника</option>
              {(suppliers as any[]).filter((s: any) => s.isActive).map((s: any) =>
                <option key={s.id} value={s.id}>🏭 {s.name}</option>
              )}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1.5">
                Кількість ({item.product?.unit || 'кг'})
              </label>
              <input type="number" step="0.001" min="0.001" value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1.5">Ціна/кг (з ПДВ)</label>
              <input type="number" step="0.01" min="0" value={pricePerKg}
                onChange={(e) => setPricePerKg(e.target.value)}
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" placeholder="0.00" />
            </div>
          </div>
          {priceNum > 0 && qtyNum > 0 && (
            <div className="grid grid-cols-2 gap-2 bg-blue-50 rounded-xl p-3">
              <div className="text-center">
                <div className="text-[10px] text-gray-400 mb-0.5">Без ПДВ</div>
                <div className="text-sm font-bold text-gray-700">{(priceNum / 1.2).toFixed(2)} ₴/кг</div>
              </div>
              <div className="text-center">
                <div className="text-[10px] text-gray-400 mb-0.5">Сума з ПДВ</div>
                <div className="text-sm font-bold text-green-600">{(priceNum * qtyNum).toFixed(2)} ₴</div>
              </div>
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1.5">Дата надходження</label>
            <input type="date" value={arrivedAt} onChange={(e) => setArrivedAt(e.target.value)}
              className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1.5">Коментар</label>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2}
              className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
              placeholder="Необов'язково..." />
          </div>
          {error && <div className="text-red-500 text-sm bg-red-50 border border-red-100 px-3 py-2.5 rounded-xl">⚠️ {error}</div>}
        </div>
        <div className="px-5 pb-5 pt-4 border-t flex gap-2 shrink-0">
          <button onClick={onClose} className="flex-1 border border-gray-200 text-gray-600 text-sm px-4 py-2.5 rounded-xl hover:bg-gray-50">Скасувати</button>
          <button onClick={handleSave} disabled={loading}
            className="flex-1 bg-blue-600 text-white text-sm px-4 py-2.5 rounded-xl hover:bg-blue-700 disabled:opacity-50 font-bold">
            {loading ? 'Зберігаю...' : 'Зберегти'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── WarehouseModal ───────────────────────────────────────────────────────────
function freshnessBadge(arrivedAt: string): { label: string; cls: string } {
  const days = Math.floor((Date.now() - new Date(arrivedAt).getTime()) / 86400000);
  if (days <= 1) return { label: 'сьогодні', cls: 'bg-emerald-100 text-emerald-700' };
  if (days <= 3) return { label: `${days} дн.`, cls: 'bg-emerald-100 text-emerald-700' };
  if (days <= 7) return { label: `${days} дн.`, cls: 'bg-amber-100 text-amber-700' };
  return { label: `${days} дн.`, cls: 'bg-red-100 text-red-600' };
}

function WarehouseModal({ warehouse, onClose, onMovement, onProduction }: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  warehouse: any; onClose: () => void; onMovement: () => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onProduction: (item: any) => void;
}) {
  const { user } = useAuthStore();
  const isInspector = user?.role === 'INSPECTOR';
  const isAdmin = user?.role === 'ADMIN';
  const [formFilter, setFormFilter] = useState<'ALL' | 'FORM_1' | 'FORM_2'>(isInspector ? 'FORM_1' : 'ALL');
  const [search, setSearch] = useState('');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [editingItem, setEditingItem] = useState<any | null>(null);
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const items = warehouse.stockItems || [];
  const filtered = (formFilter === 'ALL' ? items : items.filter((i: any) => i.form === formFilter))
    .filter((i: any) => Number(i.quantity) > 0)
    .filter((i: any) => !search || i.product.name.toLowerCase().includes(search.toLowerCase()))
    // Найновіші партії — першими
    .sort((a: any, b: any) => new Date(b.arrivedAt).getTime() - new Date(a.arrivedAt).getTime());

  const totalSum = filtered.reduce((s: number, i: any) => s + Number(i.quantity) * Number(i.pricePerKg ?? 0), 0);
  const totalSumNoVat = totalSum / (1 + VAT_RATE);
  const totalKg = filtered.filter((i: any) => i.product.unit === 'кг').reduce((s: number, i: any) => s + Number(i.quantity), 0);
  const totalPcs = filtered.filter((i: any) => i.product.unit === 'шт').reduce((s: number, i: any) => s + Number(i.quantity), 0);
  const type = warehouse.type as WarehouseType;

  // Групуємо по продукту, всередині групи лишається сортування найновіше → найстаріше
  const groups = Object.entries(
    filtered.reduce((acc: Record<string, any[]>, item: any) => {
      const key = item.product.name;
      if (!acc[key]) acc[key] = [];
      acc[key].push(item);
      return acc;
    }, {}),
  ) as [string, any[]][];
  /* eslint-enable @typescript-eslint/no-explicit-any */
  // Сортуємо групи продуктів за датою найновішої партії
  groups.sort(([, a], [, b]) => new Date(b[0].arrivedAt).getTime() - new Date(a[0].arrivedAt).getTime());

  const th = 'px-3 py-2 text-[11px] font-semibold text-gray-500 uppercase tracking-wider whitespace-nowrap';
  const theme = warehouseTypeTheme[type] ?? defaultTheme;

  return (
    <>
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-2 sm:p-4">
      <div className={`bg-white rounded-xl shadow-xl w-full max-w-5xl max-h-[95vh] flex flex-col overflow-hidden border-t-4 ${theme.bar}`}>

        {/* ── Шапка ── */}
        <div className={`px-5 py-3.5 border-b ${theme.border} ${theme.soft} shrink-0 flex items-start justify-between gap-3`}>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xl leading-none">{warehouseTypeIcon[type] ?? '🏭'}</span>
              <h2 className={`font-bold text-lg leading-tight ${theme.text}`}>{warehouse.name}</h2>
            </div>
            <span className="text-xs text-gray-600 pl-[30px]">{warehouseTypeLabel[type]}</span>
          </div>
          <button onClick={onClose} className="w-8 h-8 rounded-md hover:bg-white/70 flex items-center justify-center text-gray-500 text-2xl leading-none shrink-0">×</button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-gray-200 border-b border-gray-200 shrink-0">
          {[
            { label: 'Позицій', value: String(filtered.length), cls: 'text-blue-700' },
            { label: 'Обсяг', value: [totalKg > 0 ? `${fmtQty(totalKg)} кг` : '', totalPcs > 0 ? `${Math.round(totalPcs)} шт` : ''].filter(Boolean).join(' + ') || '0', cls: 'text-cyan-700' },
            { label: 'Без ПДВ', value: `${fmtUah(totalSumNoVat)} ₴`, cls: 'text-gray-800' },
            { label: 'З ПДВ', value: `${fmtUah(totalSum)} ₴`, cls: 'text-emerald-700' },
          ].map((stat) => (
            <div key={stat.label} className="px-4 py-2">
              <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider">{stat.label}</div>
              <div className={`font-bold tabular-nums ${stat.cls}`}>{stat.value}</div>
            </div>
          ))}
        </div>

        {/* ── Фільтри ── */}
        <div className="px-4 py-2.5 border-b border-gray-200 bg-gray-50/60 flex items-center gap-2 shrink-0 flex-wrap">
          {!isInspector && (
            <div className="flex rounded-lg border border-gray-300 overflow-hidden text-xs bg-white">
              {[{ value: 'ALL', label: 'Всі', on: 'bg-gray-800 text-white' }, { value: 'FORM_1', label: 'Ф1', on: 'bg-blue-600 text-white' }, { value: 'FORM_2', label: 'Ф2', on: 'bg-orange-500 text-white' }].map((f) => (
                <button key={f.value} onClick={() => setFormFilter(f.value as typeof formFilter)}
                  className={`px-3 py-1.5 font-semibold ${formFilter === f.value ? f.on : 'text-gray-600 hover:bg-gray-50'}`}>
                  {f.label}
                </button>
              ))}
            </div>
          )}
          <input type="text" value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder="Пошук по назві..."
            className="flex-1 min-w-[160px] border border-gray-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-gray-400 bg-white" />
          <span className="text-xs text-gray-500 shrink-0">найновіші партії вгорі</span>
        </div>

        {/* ── Тіло: таблиця партій, згрупована по продуктах ── */}
        <div className="flex-1 overflow-y-auto">
          {groups.length === 0 ? (
            <div className="text-center text-gray-400 py-16 text-sm">Склад порожній</div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b border-gray-200 sticky top-0 z-10">
                <tr className="text-left">
                  <th className={th}>Партія</th>
                  <th className={th}>Форма</th>
                  <th className={th}>Постачальник</th>
                  <th className={`${th} text-right`}>Кількість</th>
                  <th className={`${th} text-right`}>Ціна з ПДВ</th>
                  <th className={`${th} text-right`}>Сума</th>
                  {isAdmin && <th className={th} />}
                </tr>
              </thead>
              {groups.map(([productName, stockItems]) => {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const productQty = stockItems.reduce((s: number, i: any) => s + Number(i.quantity), 0);
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const productSum = stockItems.reduce((s: number, i: any) => s + Number(i.quantity) * Number(i.pricePerKg ?? 0), 0);
                const unit = stockItems[0]?.product?.unit || 'кг';
                return (
                  <tbody key={productName} className="border-b border-gray-200">
                    <tr className={theme.soft}>
                      <td colSpan={3} className="px-3 py-2">
                        <span className={`font-semibold ${theme.text}`}>{productName}</span>
                        <span className="ml-2 text-xs text-gray-500">{stockItems.length} {stockItems.length === 1 ? 'партія' : 'партій'}</span>
                      </td>
                      <td className="px-3 py-2 text-right font-semibold text-gray-900 tabular-nums whitespace-nowrap">{fmtQty(productQty, unit)} {unit}</td>
                      <td />
                      <td className="px-3 py-2 text-right font-semibold text-emerald-700 tabular-nums whitespace-nowrap">{productSum > 0 ? `${fmtUah(productSum)} ₴` : ''}</td>
                      {isAdmin && <td />}
                    </tr>
                    {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                    {stockItems.map((item: any) => {
                      const qty = Number(item.quantity);
                      const price = Number(item.pricePerKg ?? 0);
                      const fresh = freshnessBadge(item.arrivedAt);
                      return (
                        <tr key={item.id} className="border-t border-gray-100 hover:bg-gray-50 group">
                          <td className="px-3 py-2 pl-6 whitespace-nowrap">
                            <span className="text-gray-700 tabular-nums">{fmtDate(item.arrivedAt)}</span>
                            <span className={`ml-2 text-[11px] px-1.5 py-0.5 rounded-full font-semibold ${fresh.cls}`}>{fresh.label}</span>
                          </td>
                          <td className="px-3 py-2"><FormTag form={item.form} /></td>
                          <td className="px-3 py-2 text-violet-700 truncate max-w-[180px]">{item.supplier?.name || <span className="text-gray-300">—</span>}</td>
                          <td className="px-3 py-2 text-right text-gray-900 tabular-nums whitespace-nowrap">
                            {fmtQty(qty, item.product.unit)} <span className="text-gray-400 text-xs">{item.product.unit}</span>
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                            {price > 0 ? (
                              <>
                                <div className="text-gray-800">{fmtUah(price)}</div>
                                <div className="text-gray-400 text-[11px]">{fmtUah(price / (1 + VAT_RATE))} б/ПДВ</div>
                              </>
                            ) : <span className="text-gray-300">—</span>}
                          </td>
                          <td className="px-3 py-2 text-right font-semibold text-emerald-700 tabular-nums whitespace-nowrap">
                            {qty * price > 0 ? fmtUah(qty * price) : <span className="text-gray-300 font-normal">—</span>}
                          </td>
                          {isAdmin && (
                            <td className="px-2 py-2 text-right whitespace-nowrap">
                              <div className="inline-flex gap-1 opacity-60 group-hover:opacity-100">
                                {(warehouse.type === 'RAW_MATERIAL' || warehouse.type === 'FRIDGE') && (
                                  <button onClick={() => onProduction({ warehouseId: warehouse.id, stockItemId: item.id, quantity: String(qty) })}
                                    title="Провести виробництво з цієї партії"
                                    className="text-xs px-2 py-1 rounded-md border border-violet-200 bg-violet-50 text-violet-700 hover:bg-violet-100">
                                    Виробн.
                                  </button>
                                )}
                                <button onClick={() => setEditingItem(item)}
                                  className="text-xs px-2 py-1 rounded-md border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100">
                                  Змінити
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                );
              })}
            </table>
          )}
        </div>

        {/* ── Підсумок + дії ── */}
        <div className="border-t border-gray-200 px-5 py-3 shrink-0 flex flex-wrap items-center gap-3">
          <div className="text-sm text-gray-600 tabular-nums">
            Всього: <span className="font-semibold text-gray-900">{totalKg > 0 && `${fmtQty(totalKg)} кг`}{totalKg > 0 && totalPcs > 0 && ' · '}{totalPcs > 0 && `${Math.round(totalPcs)} шт`}</span>
            {totalSum > 0 && <span className="ml-2 font-semibold text-gray-900">{fmtUah(totalSum)} ₴</span>}
          </div>
          <div className="flex gap-2 ml-auto">
            <button onClick={onClose} className="border border-gray-300 text-gray-700 text-sm px-4 py-2 rounded-lg hover:bg-gray-50 font-medium">Закрити</button>
            <button onClick={onMovement} className="bg-blue-600 text-white text-sm px-4 py-2 rounded-lg hover:bg-blue-700 font-semibold">+ Рух товару</button>
          </div>
        </div>
      </div>
    </div>
    {editingItem && (
      <EditStockItemModal item={editingItem} onClose={() => setEditingItem(null)} onSaved={() => setEditingItem(null)} />
    )}
    </>
  );
}

// ─── SupplierInvoiceModal — накладна з кількома товарами ─────────────────────
interface InvoiceItemRow { productId: string; quantity: string; pricePerKg: string; comment: string }

function SupplierInvoiceModal({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const [supplierId, setSupplierId] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().slice(0, 10));
  const [warehouseId, setWarehouseId] = useState('');
  const [form, setForm] = useState<FormType>('FORM_1');
  const [note, setNote] = useState('');
  const [items, setItems] = useState<InvoiceItemRow[]>([{ productId: '', quantity: '', pricePerKg: '', comment: '' }]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const { data: warehouses = [] } = useQuery({ queryKey: ['warehouses'], queryFn: () => api.get('/warehouses').then((r) => r.data) });
  const { data: products = [] } = useQuery({ queryKey: ['products-active'], queryFn: () => api.get('/products/active').then((r) => r.data) });
  const { data: suppliers = [] } = useQuery({ queryKey: ['suppliers'], queryFn: () => api.get('/warehouses/suppliers').then((r) => r.data) });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const inWarehouses = (warehouses as any[]).filter((w) => w.isActive && (w.type === 'FRIDGE' || w.type === 'SUPPLIES'));

  const addItem = () => setItems((prev) => [...prev, { productId: '', quantity: '', pricePerKg: '', comment: '' }]);
  const removeItem = (idx: number) => setItems((prev) => prev.filter((_, i) => i !== idx));
  const updateItem = (idx: number, key: keyof InvoiceItemRow, val: string) =>
    setItems((prev) => prev.map((r, i) => (i === idx ? { ...r, [key]: val } : r)));

  // Точно той самий розрахунок, що й на бекенді — щоб попередній перегляд завжди збігався
  const validItems = items.filter((i) => i.productId && Number(i.quantity) > 0 && Number(i.pricePerKg) > 0);
  const totalWithVat = validItems.reduce((s, i) => s + Math.round(Number(i.quantity) * Number(i.pricePerKg) * 100) / 100, 0);
  const totalNoVat = Number((totalWithVat / 1.2).toFixed(2));
  const totalVat = Number((totalWithVat - totalNoVat).toFixed(2));

  const handleSave = async () => {
    if (!supplierId) return setError('Оберіть постачальника');
    if (!warehouseId) return setError('Оберіть склад');
    if (!invoiceDate) return setError('Вкажіть дату накладної');
    if (validItems.length === 0) return setError('Додайте хоча б одну позицію з кількістю і ціною');
    setLoading(true); setError('');
    try {
      await api.post('/supplier-invoices', {
        supplierId, invoiceNumber: invoiceNumber || undefined, invoiceDate, warehouseId, form,
        note: note || undefined,
        items: validItems.map((i) => ({ productId: i.productId, quantity: Number(i.quantity), pricePerKg: Number(i.pricePerKg), comment: i.comment || undefined })),
      });
      queryClient.invalidateQueries({ queryKey: ['warehouses'] });
      queryClient.invalidateQueries({ queryKey: ['stock'] });
      queryClient.invalidateQueries({ queryKey: ['movements'] });
      queryClient.invalidateQueries({ queryKey: ['incoming-movements'] });
      onClose();
    } catch (e: any) {
      setError(e.response?.data?.message || 'Помилка збереження');
    } finally { setLoading(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-3">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[95vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b shrink-0 flex items-center justify-between bg-gradient-to-r from-emerald-600 to-teal-600">
          <div>
            <h2 className="font-bold text-white text-lg">📄 Накладна постачальника</h2>
            <p className="text-emerald-100 text-xs mt-0.5">Декілька товарів в одній накладній — потрапляє в реєстр постачальників</p>
          </div>
          <button onClick={onClose} className="text-white/70 hover:text-white text-2xl leading-none">×</button>
        </div>

        <div className="overflow-y-auto flex-1 p-6 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1.5">Постачальник *</label>
              <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500">
                <option value="">Оберіть...</option>
                {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                {(suppliers as any[]).filter((s) => s.isActive).map((s) => <option key={s.id} value={s.id}>🏭 {s.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1.5">Склад *</label>
              <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500">
                <option value="">Оберіть...</option>
                {inWarehouses.map((w) => <option key={w.id} value={w.id}>{warehouseTypeIcon[w.type as WarehouseType]} {w.name}</option>)}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1.5">№ накладної</label>
              <input value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} placeholder="напр. 1234"
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1.5">Дата накладної *</label>
              <input type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)}
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1.5">Форма оплати</label>
              <div className="flex rounded-xl border border-gray-200 overflow-hidden text-sm">
                {(['FORM_1', 'FORM_2'] as FormType[]).map((f) => (
                  <button key={f} onClick={() => setForm(f)}
                    className={`flex-1 py-2 transition-colors text-xs font-medium ${form === f ? 'bg-emerald-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}>
                    {f === 'FORM_1' ? '🏦 Ф1' : '💵 Ф2'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Позиції */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-semibold text-gray-400 uppercase tracking-wide">Товари в накладній</label>
              <button onClick={addItem} className="text-xs text-emerald-600 hover:text-emerald-700 font-semibold">+ Додати товар</button>
            </div>
            <div className="space-y-2">
              {items.map((item, idx) => {
                const lineTotal = Number(item.quantity) > 0 && Number(item.pricePerKg) > 0
                  ? Math.round(Number(item.quantity) * Number(item.pricePerKg) * 100) / 100 : 0;
                return (
                  <div key={idx} className="bg-gray-50 border border-gray-200 rounded-xl p-2.5 space-y-2">
                    <div className="flex items-center gap-2">
                      <select value={item.productId} onChange={(e) => updateItem(idx, 'productId', e.target.value)}
                        className="flex-1 min-w-0 border border-gray-300 rounded-lg px-2 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white">
                        <option value="">Продукт...</option>
                        {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                        {(products as any[]).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                      <input type="number" step="0.001" min="0" value={item.quantity} onChange={(e) => updateItem(idx, 'quantity', e.target.value)}
                        onWheel={(e) => e.currentTarget.blur()}
                        placeholder="кг" className="w-20 border border-gray-300 rounded-lg px-2 py-2 text-sm text-right focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white" />
                      <input type="number" step="0.01" min="0" value={item.pricePerKg} onChange={(e) => updateItem(idx, 'pricePerKg', e.target.value)}
                        onWheel={(e) => e.currentTarget.blur()}
                        placeholder="₴/кг з ПДВ" className="w-28 border border-gray-300 rounded-lg px-2 py-2 text-sm text-right focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white" />
                      <span className="w-20 text-right text-xs font-bold text-emerald-600 shrink-0">{lineTotal > 0 ? `${lineTotal.toFixed(2)}₴` : ''}</span>
                      {items.length > 1 && (
                        <button onClick={() => removeItem(idx)} className="text-red-400 hover:text-red-600 text-lg leading-none shrink-0 px-1">×</button>
                      )}
                    </div>
                    <input type="text" value={item.comment} onChange={(e) => updateItem(idx, 'comment', e.target.value)}
                      placeholder="Коментар до позиції (необов'язково)"
                      className="w-full border border-gray-200 rounded-lg px-2 py-1.5 text-xs text-gray-600 focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white" />
                  </div>
                );
              })}
            </div>
          </div>

          {/* Підсумок */}
          {totalWithVat > 0 && (
            <div className="grid grid-cols-3 gap-2 bg-emerald-50 border border-emerald-200 rounded-xl p-3">
              <div className="text-center">
                <div className="text-[10px] text-gray-400 mb-0.5">Без ПДВ</div>
                <div className="text-sm font-bold text-gray-700">{totalNoVat.toFixed(2)} ₴</div>
              </div>
              <div className="text-center">
                <div className="text-[10px] text-gray-400 mb-0.5">ПДВ 20%</div>
                <div className="text-sm font-bold text-orange-500">{totalVat.toFixed(2)} ₴</div>
              </div>
              <div className="text-center">
                <div className="text-[10px] text-gray-400 mb-0.5">Сума з ПДВ</div>
                <div className="text-sm font-bold text-emerald-600">{totalWithVat.toFixed(2)} ₴</div>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1.5">Коментар</label>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2}
              className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-none" placeholder="Необов'язково..." />
          </div>

          {error && <div className="text-red-500 text-sm bg-red-50 border border-red-100 px-3 py-2.5 rounded-xl">⚠️ {error}</div>}
        </div>

        <div className="px-6 py-4 border-t flex gap-2 shrink-0 bg-gray-50">
          <button onClick={onClose} className="flex-1 border border-gray-300 text-gray-600 text-sm px-4 py-2.5 rounded-xl hover:bg-gray-100 transition-colors">Скасувати</button>
          <button onClick={handleSave} disabled={loading}
            className="flex-2 min-w-[160px] bg-emerald-600 text-white text-sm px-6 py-2.5 rounded-xl hover:bg-emerald-700 disabled:opacity-50 transition-colors font-semibold">
            {loading ? 'Збереження...' : '📄 Зберегти накладну'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── MovementModal ────────────────────────────────────────────────────────────
function MovementModal({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const [type, setType] = useState<'IN' | 'OUT' | 'TRANSFER' | 'ADJUSTMENT'>('IN');
  const [warehouseId, setWarehouseId] = useState('');
  const [toWarehouseId, setToWarehouseId] = useState('');
  const [productId, setProductId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [comment, setComment] = useState('');
  const [form, setForm] = useState<FormType>('FORM_1');
  const [pricePerKg, setPricePerKg] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [arrivedAt, setArrivedAt] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const { data: warehouses = [] } = useQuery({ queryKey: ['warehouses'], queryFn: () => api.get('/warehouses').then((r) => r.data) });
  const { data: products = [] } = useQuery({ queryKey: ['products-active'], queryFn: () => api.get('/products/active').then((r) => r.data) });
  const { data: suppliers = [] } = useQuery({ queryKey: ['suppliers'], queryFn: () => api.get('/warehouses/suppliers').then((r) => r.data) });

  const inWarehouses = warehouses.filter((w: any) => 
    w.isActive && (w.type === 'FRIDGE' || w.type === 'SUPPLIES')
  );
  const allWarehouses = warehouses.filter((w: any) => w.isActive);

  const handleSave = async () => {
    if (!warehouseId) return setError('Оберіть склад');
    if (!productId) return setError('Оберіть продукт');
    if (!quantity || Number(quantity) <= 0) return setError('Вкажіть кількість');
    if (type === 'TRANSFER' && !toWarehouseId) return setError('Оберіть склад призначення');
    if (type === 'ADJUSTMENT' && !comment.trim()) return setError('Для ревізії потрібен коментар');
    setLoading(true);
    setError('');
    try {
      await api.post('/warehouses/movement', {
        type, warehouseId,
        ...(type === 'TRANSFER' && { toWarehouseId }),
        productId, quantity: Number(quantity),
        note: comment || undefined,
        form: type === 'IN' ? form : 'FORM_1',
        ...(type === 'IN' && pricePerKg && { pricePerKg: Number(pricePerKg) }),
        ...(type === 'IN' && supplierId && { supplierId }),
        ...(type === 'IN' && arrivedAt && { arrivedAt }),
      });
      queryClient.invalidateQueries({ queryKey: ['warehouses'] });
      queryClient.invalidateQueries({ queryKey: ['stock'] });
      queryClient.invalidateQueries({ queryKey: ['movements'] });
      onClose();
    } catch (e: any) {
      setError(e.response?.data?.message || 'Помилка збереження');
    } finally {
      setLoading(false);
    }
  };

  const qtyNum = Number(quantity) || 0;
  const priceNum = Number(pricePerKg) || 0;
  const sumWithVat = qtyNum * priceNum;
  const sumNoVat = sumWithVat / (1 + VAT_RATE);
  const priceNoVat = priceNum / (1 + VAT_RATE);

  const typeConfig = {
    IN:         { icon: '↓', label: 'Надходження',  desc: 'Прийом на холодильник',      color: 'border-green-400 bg-green-50 text-green-700' },
    OUT:        { icon: '↑', label: 'Списання',      desc: 'Зіпсований або втрачений',   color: 'border-red-400 bg-red-50 text-red-700' },
    TRANSFER:   { icon: '↔', label: 'Переміщення',   desc: 'Між складами',               color: 'border-blue-400 bg-blue-50 text-blue-700' },
    ADJUSTMENT: { icon: '⚖', label: 'Ревізія',       desc: 'Коригування залишків',        color: 'border-orange-400 bg-orange-50 text-orange-700' },
  };

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-3">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[95vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b shrink-0 flex items-center justify-between">
          <div>
            <h2 className="font-bold text-gray-800 text-lg">Рух товару</h2>
            <p className="text-xs text-gray-400 mt-0.5">Оберіть тип операції і заповніть дані</p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-2xl leading-none">×</button>
        </div>

        <div className="overflow-y-auto flex-1">
          <div className="px-6 pt-5 pb-4 border-b">
            <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-3">Тип операції</label>
            <div className="grid grid-cols-4 gap-2">
              {(Object.entries(typeConfig) as [keyof typeof typeConfig, typeof typeConfig[keyof typeof typeConfig]][]).map(([t, cfg]) => (
                <button key={t} onClick={() => { setType(t as any); setWarehouseId(''); }}
                  className={`p-3 rounded-xl border-2 text-center transition-all ${type === t ? cfg.color : 'border-gray-200 bg-white text-gray-500 hover:border-gray-300 hover:bg-gray-50'}`}>
                  <div className="text-2xl mb-1">{cfg.icon}</div>
                  <div className="font-semibold text-xs">{cfg.label}</div>
                  <div className="text-xs opacity-60 mt-0.5 leading-tight">{cfg.desc}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="px-6 py-5 space-y-4">
            <div className={`grid gap-3 ${type === 'TRANSFER' ? 'grid-cols-2' : 'grid-cols-1'}`}>
              <div>
                <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">
                  {type === 'TRANSFER' ? 'Склад відправник' : 'Склад'}
                  {type === 'IN' && <span className="text-orange-400 ml-1 normal-case font-normal">· холодильники та матеріали</span>}
                </label>
                <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}
                  className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
                  <option value="">Оберіть склад...</option>
                  {(type === 'IN' ? inWarehouses : allWarehouses).map((w: any) => (
                    <option key={w.id} value={w.id}>{warehouseTypeIcon[w.type as WarehouseType]} {w.name}</option>
                  ))}
                </select>
              </div>
              {type === 'TRANSFER' && (
                <div>
                  <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">Склад отримувач</label>
                  <select value={toWarehouseId} onChange={(e) => setToWarehouseId(e.target.value)}
                    className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
                    <option value="">Оберіть склад...</option>
                    {allWarehouses.filter((w: any) => w.id !== warehouseId).map((w: any) => (
                      <option key={w.id} value={w.id}>{warehouseTypeIcon[w.type as WarehouseType]} {w.name}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2">
                <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">Продукт</label>
                <select value={productId} onChange={(e) => setProductId(e.target.value)}
                  className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
                  <option value="">Оберіть продукт...</option>
                  {products.map((p: any) => <option key={p.id} value={p.id}>🐟 {p.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">Кількість</label>
                <div className="flex items-center gap-1.5">
                  <input type="number" step="0.001" min="0" value={quantity} onChange={(e) => setQuantity(e.target.value)}
                    className="flex-1 min-w-0 border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" placeholder="0.000" />
                  <span className="text-xs text-gray-400 bg-gray-100 px-2 py-2.5 rounded-xl border border-gray-200 shrink-0">кг</span>
                </div>
              </div>
            </div>

            {type === 'IN' && (
              <div className="bg-green-50 border border-green-200 rounded-xl p-4 space-y-4">
                <div className="text-xs font-semibold text-green-700 uppercase tracking-wide">↓ Параметри надходження</div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-green-600 font-medium mb-1.5">Форма оплати</label>
                    <div className="flex rounded-lg border border-green-200 overflow-hidden text-sm">
                      {(['FORM_1', 'FORM_2'] as FormType[]).map((f) => (
                        <button key={f} onClick={() => setForm(f)}
                          className={`flex-1 py-2 transition-colors text-xs ${form === f ? 'bg-green-600 text-white' : 'bg-white text-gray-600 hover:bg-green-50'}`}>
                          {f === 'FORM_1' ? '🏦 Ф1' : '💵 Ф2'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs text-green-600 font-medium mb-1.5">Постачальник</label>
                    <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}
                      className="w-full border border-green-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-green-500 bg-white">
                      <option value="">Без постачальника</option>
                      {suppliers.filter((s: any) => s.isActive).map((s: any) => <option key={s.id} value={s.id}>🏭 {s.name}</option>)}
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-green-600 font-medium mb-1.5">Ціна з ПДВ (₴/кг)<span className="text-green-400 ml-1 font-normal">— необов'язково</span></label>
                  <div className="flex items-center gap-2">
                    <input type="number" step="0.01" min="0" value={pricePerKg} onChange={(e) => setPricePerKg(e.target.value)}
                      className="flex-1 border border-green-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-green-500 bg-white" placeholder="0.00" />
                    <span className="text-xs text-green-500 bg-white px-3 py-2 rounded-lg border border-green-200 shrink-0">₴/кг</span>
                  </div>
                </div>
                {priceNum > 0 && qtyNum > 0 && (
                  <div className="grid grid-cols-4 gap-2 pt-1">
                    {[
                      { label: 'Ціна без ПДВ', value: `${priceNoVat.toFixed(2)} ₴/кг`, color: 'text-gray-700' },
                      { label: 'ПДВ 20%', value: `${(priceNum - priceNoVat).toFixed(2)} ₴/кг`, color: 'text-orange-500' },
                      { label: 'Сума без ПДВ', value: `${sumNoVat.toFixed(2)} ₴`, color: 'text-gray-700' },
                      { label: 'Сума з ПДВ', value: `${sumWithVat.toFixed(2)} ₴`, color: 'text-green-600' },
                    ].map((c) => (
                      <div key={c.label} className="bg-white rounded-lg p-2 text-center border border-green-100">
                        <div className="text-[10px] text-gray-400 mb-0.5">{c.label}</div>
                        <div className={`text-xs font-bold ${c.color}`}>{c.value}</div>
                      </div>
                    ))}
                  </div>
                )}
                <div>
                  <label className="block text-xs text-green-600 font-medium mb-1.5">Дата надходження<span className="text-green-400 ml-1 font-normal">— необов'язково, за замовч. сьогодні</span></label>
                  <input type="date" value={arrivedAt} onChange={(e) => setArrivedAt(e.target.value)}
                    className="w-full border border-green-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-green-500 bg-white" />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">
                Коментар{type === 'ADJUSTMENT' && <span className="text-red-400 ml-1 normal-case font-normal">* обов'язково</span>}
              </label>
              <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={2}
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
                placeholder={type === 'ADJUSTMENT' ? 'Причина ревізії — обов\'язково...' : 'Необов\'язково...'} />
            </div>

            {error && (
              <div className="text-red-500 text-sm bg-red-50 px-4 py-3 rounded-xl border border-red-100 flex items-center gap-2">
                <span>⚠️</span> {error}
              </div>
            )}
          </div>
        </div>

        <div className="px-6 py-4 border-t flex gap-2 shrink-0 bg-gray-50">
          <button onClick={onClose} className="flex-1 border border-gray-300 text-gray-600 text-sm px-4 py-2.5 rounded-xl hover:bg-gray-100 transition-colors">Скасувати</button>
          <button onClick={handleSave} disabled={loading}
            className="flex-2 min-w-[160px] bg-blue-600 text-white text-sm px-6 py-2.5 rounded-xl hover:bg-blue-700 disabled:opacity-50 transition-colors font-semibold">
            {loading ? 'Збереження...' : `${typeConfig[type].icon} ${typeConfig[type].label}`}
          </button>
        </div>
      </div>
    </div>
  );
}

function ReturnDetailsModal({ ret, onClose, onUpdated }: {
  ret: any;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState(ret.note || '');
  const [items, setItems] = useState(ret.items.map((i: any) => ({
    productId: i.product.id,
    totalQty: String(i.totalQty),
    goodQty: String(i.goodQty),
    warehouseId: i.warehouse.id,
  })));
  const [loading, setLoading] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [error, setError] = useState('');

  const { data: products = [] } = useQuery({
    queryKey: ['products-active'],
    queryFn: () => api.get('/products/active').then(r => r.data),
  });
  const { data: warehouses = [] } = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => api.get('/warehouses').then(r => r.data),
  });

  const fishProducts = (products as any[]).filter(p => p.category !== 'SUPPLY');
  const activeWarehouses = (warehouses as any[]).filter(w => w.isActive && w.type !== 'SUPPLIES');

  const getWasteQty = (item: any) => Math.max(0, (Number(item.totalQty) || 0) - (Number(item.goodQty) || 0));

  const updateItem = (idx: number, key: string, val: string) =>
    setItems((prev: any[]) => prev.map((r: any, i: number) => i === idx ? { ...r, [key]: val } : r));
  const addItem = () => setItems((prev: any[]) => [...prev, { productId: '', totalQty: '', goodQty: '', warehouseId: '' }]);
  const removeItem = (idx: number) => setItems((prev: any[]) => prev.filter((_: any, i: number) => i !== idx));

  const handleSave = async () => {
    if (items.some((i: any) => !i.productId || !i.totalQty || !i.goodQty || !i.warehouseId)) {
      return setError('Заповніть всі поля');
    }
    if (items.some((i: any) => Number(i.goodQty) > Number(i.totalQty))) {
      return setError('Добра кількість не може перевищувати загальну');
    }
    setLoading(true); setError('');
    try {
      await api.patch(`/client-returns/${ret.id}`, {
        note: note || undefined,
        items: items.map((i: any) => ({
          productId: i.productId,
          totalQty: Number(i.totalQty),
          goodQty: Number(i.goodQty),
          wasteQty: Number(i.totalQty) - Number(i.goodQty),
          warehouseId: i.warehouseId,
        })),
      });
      queryClient.invalidateQueries({ queryKey: ['client-returns'] });
      onUpdated();
      onClose();
    } catch (e: any) {
      setError(e.response?.data?.message || 'Помилка збереження');
    } finally { setLoading(false); }
  };

  const handleResolve = async () => {
    setResolving(true);
    try {
      await api.patch(`/client-returns/${ret.id}/resolve`);
      queryClient.invalidateQueries({ queryKey: ['client-returns'] });
      onUpdated();
      onClose();
    } catch {} finally { setResolving(false); }
  };

  const handleUnresolve = async () => {
    setResolving(true);
    try {
      await api.patch(`/client-returns/${ret.id}`, { resolvedAt: null });
      queryClient.invalidateQueries({ queryKey: ['client-returns'] });
      onUpdated();
      onClose();
    } catch {} finally { setResolving(false); }
  };

  const isResolved = !!ret.resolvedAt;

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-3">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[95vh] flex flex-col overflow-hidden">

        {/* Шапка */}
        <div className="px-6 py-4 border-b shrink-0 flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xl">↩</span>
              <h2 className="font-bold text-gray-800 text-lg">Повернення</h2>
              {isResolved
                ? <span className="text-xs px-2 py-0.5 rounded-full bg-green-100 text-green-700 font-bold">✓ Враховано</span>
                : <span className="text-xs px-2 py-0.5 rounded-full bg-orange-100 text-orange-700 font-bold">⏳ Відкрито</span>
              }
            </div>
            <div className="text-xs text-gray-400 mt-0.5">
              {ret.client?.name}
              {ret.deliveryPoint && <span> · 📍 {ret.deliveryPoint.name}</span>}
              <span> · {new Date(ret.createdAt).toLocaleDateString('uk-UA')}</span>
            </div>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-2xl leading-none">×</button>
        </div>

        <div className="overflow-y-auto flex-1 p-6 space-y-5">

          {/* Позиції */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <label className="text-xs font-bold text-gray-500 uppercase tracking-wide">Продукція</label>
              <button onClick={addItem} className="text-xs text-blue-600 hover:text-blue-700 font-semibold">+ Додати рядок</button>
            </div>

            <div className="grid grid-cols-12 gap-2 mb-2 px-1">
              <div className="col-span-3 text-[10px] text-gray-400 font-semibold uppercase tracking-wide">Продукт</div>
              <div className="col-span-2 text-[10px] text-gray-400 font-semibold uppercase tracking-wide text-right">Всього кг</div>
              <div className="col-span-2 text-[10px] text-gray-400 font-semibold uppercase tracking-wide text-right">Добра кг</div>
              <div className="col-span-2 text-[10px] text-gray-400 font-semibold uppercase tracking-wide text-right">Утиль кг</div>
              <div className="col-span-2 text-[10px] text-gray-400 font-semibold uppercase tracking-wide">Склад</div>
              <div className="col-span-1" />
            </div>

            <div className="space-y-2">
              {items.map((item: any, idx: number) => {
                const waste = getWasteQty(item);
                const isOverflow = Number(item.goodQty) > Number(item.totalQty);
                const goodPct = Number(item.totalQty) > 0
                  ? (Number(item.goodQty) / Number(item.totalQty)) * 100 : 0;

                return (
                  <div key={idx} className={`rounded-xl border p-3 transition-all ${isOverflow ? 'border-red-200 bg-red-50' : 'border-gray-200 bg-gray-50'}`}>
                    <div className="grid grid-cols-12 gap-2 items-center">
                      <div className="col-span-3">
                        <select value={item.productId} onChange={e => updateItem(idx, 'productId', e.target.value)}
                          className="w-full border border-gray-300 rounded-lg px-2 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white">
                          <option value="">Оберіть...</option>
                          {fishProducts.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
                        </select>
                      </div>
                      <div className="col-span-2">
                        <input type="number" step="0.001" min="0" value={item.totalQty}
                          onChange={e => updateItem(idx, 'totalQty', e.target.value)}
                          className="w-full border border-gray-300 rounded-lg px-2 py-2 text-xs text-right focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white" />
                      </div>
                      <div className="col-span-2">
                        <input type="number" step="0.001" min="0" value={item.goodQty}
                          onChange={e => updateItem(idx, 'goodQty', e.target.value)}
                          className={`w-full border rounded-lg px-2 py-2 text-xs text-right focus:outline-none focus:ring-2 focus:ring-green-500 bg-white ${isOverflow ? 'border-red-300' : 'border-gray-300'}`} />
                      </div>
                      <div className="col-span-2 text-right">
                        <div className={`text-sm font-bold ${waste > 0 ? 'text-red-500' : 'text-gray-300'}`}>
                          {waste > 0 ? waste.toFixed(3) : '—'}
                        </div>
                      </div>
                      <div className="col-span-2">
                        <select value={item.warehouseId} onChange={e => updateItem(idx, 'warehouseId', e.target.value)}
                          className="w-full border border-gray-300 rounded-lg px-2 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white">
                          <option value="">Склад...</option>
                          {activeWarehouses.map((w: any) => <option key={w.id} value={w.id}>{w.name}</option>)}
                        </select>
                      </div>
                      <div className="col-span-1 flex justify-center">
                        {items.length > 1 && (
                          <button onClick={() => removeItem(idx)} className="text-red-400 hover:text-red-600 text-lg">×</button>
                        )}
                      </div>
                    </div>
                    {Number(item.totalQty) > 0 && !isOverflow && (
                      <div className="mt-2 space-y-1">
                        <div className="flex justify-between text-[10px] text-gray-400">
                          <span>Придатність: <b className={goodPct >= 70 ? 'text-green-600' : goodPct >= 40 ? 'text-yellow-600' : 'text-red-500'}>{goodPct.toFixed(0)}%</b></span>
                          {waste > 0 && <span className="text-red-400">Утиль: {waste.toFixed(3)} кг</span>}
                        </div>
                        <div className="w-full bg-red-100 rounded-full h-1.5">
                          <div className="h-1.5 rounded-full transition-all" style={{
                            width: `${Math.min(goodPct, 100)}%`,
                            background: goodPct >= 70 ? '#10b981' : goodPct >= 40 ? '#f59e0b' : '#ef4444',
                          }} />
                        </div>
                      </div>
                    )}
                    {isOverflow && <div className="mt-1 text-xs text-red-500 font-semibold">⚠️ Добра кількість перевищує загальну</div>}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Примітка */}
          <div>
            <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">Коментар</label>
            <textarea value={note} onChange={e => setNote(e.target.value)} rows={2}
              className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
              placeholder="Причина повернення..." />
          </div>

          {error && (
            <div className="text-red-500 text-sm bg-red-50 border border-red-100 px-4 py-3 rounded-xl">⚠️ {error}</div>
          )}
        </div>

        {/* Кнопки */}
        <div className="px-6 py-4 border-t bg-gray-50 shrink-0 space-y-2">
          <div className="flex gap-2">
            {isResolved ? (
              <button onClick={handleUnresolve} disabled={resolving}
                className="flex-1 border border-orange-200 text-orange-600 text-sm px-4 py-2.5 rounded-xl hover:bg-orange-50 disabled:opacity-50 font-semibold">
                {resolving ? '...' : '↩ Відкрити знову'}
              </button>
            ) : (
              <button onClick={handleResolve} disabled={resolving}
                className="flex-1 bg-green-600 text-white text-sm px-4 py-2.5 rounded-xl hover:bg-green-700 disabled:opacity-50 font-semibold">
                {resolving ? '...' : '✓ Відмітити як враховане'}
              </button>
            )}
            <button onClick={handleSave} disabled={loading}
              className="flex-1 bg-blue-600 text-white text-sm px-4 py-2.5 rounded-xl hover:bg-blue-700 disabled:opacity-50 font-bold">
              {loading ? 'Зберігаю...' : '💾 Зберегти зміни'}
            </button>
          </div>
          <button onClick={onClose} className="w-full border border-gray-200 text-gray-600 text-sm px-4 py-2.5 rounded-xl hover:bg-gray-100">
            Закрити
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Пагінація (дані завантажуються сторінками з БД) ─────────────────────────
function useDebounced<T>(value: T, ms = 350): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function Pager({ page, totalPages, total, limit, onPage, onLimit, fetching }: {
  page: number; totalPages: number; total: number; limit: number;
  onPage: (p: number) => void; onLimit: (l: number) => void; fetching?: boolean;
}) {
  const pages: (number | '…')[] = [];
  if (totalPages <= 7) for (let i = 1; i <= totalPages; i++) pages.push(i);
  else {
    pages.push(1);
    if (page > 3) pages.push('…');
    for (let i = Math.max(2, page - 1); i <= Math.min(totalPages - 1, page + 1); i++) pages.push(i);
    if (page < totalPages - 2) pages.push('…');
    pages.push(totalPages);
  }
  const btn = 'min-w-[32px] h-8 px-2 text-sm rounded-md border transition-colors disabled:opacity-40 disabled:cursor-not-allowed';
  const from = total === 0 ? 0 : (page - 1) * limit + 1;
  const to = Math.min(total, page * limit);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 border-t border-gray-200 bg-gray-50/60">
      <div className="flex items-center gap-3 text-xs text-gray-500">
        <span className="tabular-nums">{from}–{to} з {total}</span>
        <label className="flex items-center gap-1.5">
          На сторінці
          <select value={limit} onChange={(e) => onLimit(Number(e.target.value))}
            className="border border-gray-300 rounded-md px-1.5 py-1 text-xs bg-white focus:outline-none">
            {[25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        {fetching && <span className="text-gray-400">оновлення…</span>}
      </div>
      {totalPages > 1 && (
        <div className="flex items-center gap-1">
          <button className={`${btn} border-gray-300 bg-white text-gray-600 hover:bg-gray-100`} disabled={page <= 1} onClick={() => onPage(page - 1)}>‹</button>
          {pages.map((p, i) => p === '…'
            ? <span key={`e${i}`} className="px-1 text-gray-400 text-sm">…</span>
            : <button key={p} onClick={() => onPage(p)}
                className={`${btn} ${p === page ? 'border-blue-600 bg-blue-600 text-white' : 'border-gray-300 bg-white text-gray-600 hover:bg-gray-100'}`}>{p}</button>)}
          <button className={`${btn} border-gray-300 bg-white text-gray-600 hover:bg-gray-100`} disabled={page >= totalPages} onClick={() => onPage(page + 1)}>›</button>
        </div>
      )}
    </div>
  );
}

const fieldCls = 'w-full border border-gray-300 rounded-lg px-2.5 py-1.5 text-sm text-gray-800 bg-white focus:outline-none focus:ring-1 focus:ring-gray-400';
const labelCls = 'block text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1';
const thCls = 'px-3 py-2 text-[11px] font-semibold text-gray-500 uppercase tracking-wider whitespace-nowrap';

function FormTag({ form }: { form?: string | null }) {
  if (!form) return <span className="text-gray-300">—</span>;
  return (
    <span className={`inline-block text-[11px] px-1.5 py-0.5 rounded border font-semibold ${form === 'FORM_1' ? 'border-blue-200 text-blue-700 bg-blue-50' : 'border-orange-200 text-orange-700 bg-orange-50'}`}>
      {form === 'FORM_1' ? 'Ф1' : 'Ф2'}
    </span>
  );
}

function MovementTag({ type }: { type: MovementType }) {
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2 py-0.5 rounded-full border whitespace-nowrap ${movementTypePill[type] ?? 'bg-gray-50 text-gray-700 border-gray-200'}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${movementTypeDot[type] ?? 'bg-gray-400'}`} />
      {movementTypeLabel[type] ?? type}
    </span>
  );
}

function ReturnStatus({ resolved }: { resolved: boolean }) {
  return resolved
    ? <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2 py-0.5 rounded-full border border-emerald-200 bg-emerald-50 text-emerald-700 whitespace-nowrap"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />Враховано</span>
    : <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2 py-0.5 rounded-full border border-orange-200 bg-orange-50 text-orange-700 whitespace-nowrap"><span className="w-1.5 h-1.5 rounded-full bg-amber-500" />Відкрито</span>;
}

const fmtQty = (v: number, unit?: string) => v.toLocaleString('uk-UA', { minimumFractionDigits: unit === 'шт' ? 0 : 3, maximumFractionDigits: unit === 'шт' ? 0 : 3 });
const fmtUah = (v: number) => v.toLocaleString('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDate = (d: string) => new Date(d).toLocaleDateString('uk-UA');

// ─── Список рухів із серверною пагінацією ────────────────────────────────────
function MovementsList({ mode, warehouses }: {
  mode: 'incoming' | 'movements';
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  warehouses: any[];
}) {
  const { user } = useAuthStore();
  const isInspector = user?.role === 'INSPECTOR';
  const isIncoming = mode === 'incoming';
  const defaultWarehouse = isIncoming ? 'type:FRIDGE' : '';
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [form, setForm] = useState('');
  const [type, setType] = useState('');
  // Для надходжень за замовчуванням — холодильники (як і раніше)
  const [warehouse, setWarehouse] = useState(defaultWarehouse);
  const q = useDebounced(search);

  useEffect(() => { setPage(1); }, [q, from, to, form, type, warehouse, limit]);

  const params = {
    page, limit,
    ...(isIncoming ? { type: 'IN' } : type ? { type } : {}),
    ...(warehouse.startsWith('type:') ? { warehouseType: warehouse.slice(5) } : warehouse ? { warehouseId: warehouse } : {}),
    ...(form && { form }), ...(q && { search: q }), ...(from && { from }), ...(to && { to }),
  };
  const { data, isLoading, isFetching, isError } = useQuery({
    queryKey: [isIncoming ? 'incoming-movements' : 'movements', params],
    queryFn: () => api.get('/warehouses/movements-page', { params }).then((r) => r.data),
    placeholderData: keepPreviousData,
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows: any[] = data?.data ?? [];
  const total: number = data?.total ?? 0;
  const hasFilters = !!(search || from || to || form || type || warehouse !== defaultWarehouse);
  const reset = () => { setSearch(''); setFrom(''); setTo(''); setForm(''); setType(''); setWarehouse(defaultWarehouse); };

  return (
    <div className="space-y-3">
      <div className="bg-white border border-gray-200 rounded-xl p-3">
        <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
          <div className="col-span-2">
            <label className={labelCls}>Пошук</label>
            <input value={search} onChange={(e) => setSearch(e.target.value)}
              placeholder={isIncoming ? 'Продукт, постачальник, коментар' : 'Продукт, примітка'} className={fieldCls} />
          </div>
          <div>
            <label className={labelCls}>Склад</label>
            <select value={warehouse} onChange={(e) => setWarehouse(e.target.value)} className={fieldCls}>
              <option value="">Всі склади</option>
              {isIncoming && <option value="type:FRIDGE">Холодильники</option>}
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
          {isIncoming ? (
            isInspector ? <div /> : (
              <div>
                <label className={labelCls}>Форма</label>
                <select value={form} onChange={(e) => setForm(e.target.value)} className={fieldCls}>
                  <option value="">Всі</option>
                  <option value="FORM_1">Ф1</option>
                  <option value="FORM_2">Ф2</option>
                </select>
              </div>
            )
          ) : (
            <div>
              <label className={labelCls}>Тип руху</label>
              <select value={type} onChange={(e) => setType(e.target.value)} className={fieldCls}>
                <option value="">Всі</option>
                {(Object.keys(movementTypeLabel) as MovementType[]).map((t) => <option key={t} value={t}>{movementTypeLabel[t]}</option>)}
              </select>
            </div>
          )}
          <div>
            <label className={labelCls}>Від</label>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={fieldCls} />
          </div>
          <div>
            <label className={labelCls}>До</label>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={fieldCls} />
          </div>
        </div>
        {(!isIncoming && !isInspector) || hasFilters ? (
          <div className="flex flex-wrap items-center gap-3 mt-2">
            {!isIncoming && !isInspector && (
              <div className="flex rounded-lg border border-gray-300 overflow-hidden text-xs">
                {[['', 'Всі форми'], ['FORM_1', 'Ф1'], ['FORM_2', 'Ф2']].map(([v, l]) => (
                  <button key={v} onClick={() => setForm(v)}
                    className={`px-3 py-1 font-semibold ${form === v ? (v === 'FORM_1' ? 'bg-blue-600 text-white' : v === 'FORM_2' ? 'bg-orange-500 text-white' : 'bg-gray-800 text-white') : 'bg-white text-gray-600 hover:bg-gray-50'}`}>{l}</button>
                ))}
              </div>
            )}
            {hasFilters && (
              <button onClick={reset} className="text-xs text-gray-500 hover:text-gray-800 underline underline-offset-2">Скинути фільтри</button>
            )}
          </div>
        ) : null}
      </div>

      <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
        {isLoading ? (
          <div className="text-center text-gray-400 py-12 text-sm">Завантаження...</div>
        ) : isError ? (
          <div className="text-center text-red-500 py-12 text-sm">Помилка завантаження</div>
        ) : rows.length === 0 ? (
          <div className="text-center text-gray-400 py-12 text-sm">{hasFilters ? 'Нічого не знайдено' : isIncoming ? 'Надходжень ще не було' : 'Рухів ще не було'}</div>
        ) : (
          <>
            {/* Мобільний вид */}
            <div className="sm:hidden divide-y divide-gray-100">
              {rows.map((m) => {
                const qty = Math.abs(Number(m.quantity));
                const price = Number(m.pricePerKg ?? 0);
                return (
                  <div key={m.id} className="px-3 py-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium text-gray-900 text-sm truncate">{m.product?.name || '—'}</div>
                        <div className="text-xs text-gray-500 mt-0.5">
                          {fmtDate(m.createdAt)} · {m.warehouse?.name}{m.supplier?.name ? ` · ${m.supplier.name}` : ''}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-semibold text-gray-900 text-sm tabular-nums">{fmtQty(isIncoming ? qty : Number(m.quantity), m.product?.unit)} {m.product?.unit || 'кг'}</div>
                        {isIncoming && price > 0 && <div className="text-xs font-semibold text-emerald-700 tabular-nums">{fmtUah(qty * price)} ₴</div>}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 mt-1">
                      {!isIncoming && <MovementTag type={m.type} />}
                      <FormTag form={m.form} />
                      {m.note && <span className="text-xs text-gray-500 truncate">{m.note}</span>}
                    </div>
                  </div>
                );
              })}
            </div>
            {/* Десктопний вид */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 border-b border-gray-200">
                  <tr className="text-left">
                    <th className={thCls}>Дата</th>
                    {!isIncoming && <th className={thCls}>Тип</th>}
                    <th className={thCls}>Продукт</th>
                    <th className={thCls}>Склад</th>
                    {isIncoming && <th className={thCls}>Постачальник</th>}
                    <th className={`${thCls} text-right`}>Кількість</th>
                    {isIncoming && <th className={`${thCls} text-right`}>Ціна з ПДВ</th>}
                    {isIncoming && <th className={`${thCls} text-right`}>Сума</th>}
                    <th className={thCls}>Форма</th>
                    <th className={thCls}>{isIncoming ? 'Коментар' : 'Примітка'}</th>
                  </tr>
                </thead>
                <tbody className={`divide-y divide-gray-100 ${isFetching ? 'opacity-60' : ''}`}>
                  {rows.map((m) => {
                    const qty = Math.abs(Number(m.quantity));
                    const price = Number(m.pricePerKg ?? 0);
                    return (
                      <tr key={m.id} className="hover:bg-gray-50">
                        <td className="px-3 py-2 text-gray-500 whitespace-nowrap tabular-nums">{fmtDate(m.createdAt)}</td>
                        {!isIncoming && <td className="px-3 py-2"><MovementTag type={m.type} /></td>}
                        <td className="px-3 py-2 font-medium text-gray-900">{m.product?.name || '—'}</td>
                        <td className="px-3 py-2 text-gray-600 whitespace-nowrap">{m.warehouse?.name}</td>
                        {isIncoming && <td className="px-3 py-2 text-violet-700">{m.supplier?.name || <span className="text-gray-300">—</span>}</td>}
                        <td className={`px-3 py-2 text-right font-semibold tabular-nums whitespace-nowrap ${m.type === 'IN' ? 'text-emerald-700' : m.type === 'OUT' ? 'text-red-600' : 'text-gray-900'}`}>
                          {fmtQty(isIncoming ? qty : Number(m.quantity), m.product?.unit)} <span className="text-gray-400 font-normal">{m.product?.unit || 'кг'}</span>
                        </td>
                        {isIncoming && <td className="px-3 py-2 text-right text-gray-700 tabular-nums">{price > 0 ? fmtUah(price) : <span className="text-gray-300">—</span>}</td>}
                        {isIncoming && <td className="px-3 py-2 text-right font-semibold text-emerald-700 tabular-nums">{price > 0 ? fmtUah(qty * price) : <span className="text-gray-300">—</span>}</td>}
                        <td className="px-3 py-2"><FormTag form={m.form} /></td>
                        <td className="px-3 py-2 text-gray-500 max-w-[220px] truncate" title={m.note || ''}>{m.note || <span className="text-gray-300">—</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
        {total > 0 && (
          <Pager page={page} totalPages={data?.totalPages ?? 1} total={total} limit={limit}
            onPage={setPage} onLimit={setLimit} fetching={isFetching && !isLoading} />
        )}
      </div>
    </div>
  );
}

// ─── WarehousePage ────────────────────────────────────────────────────────────
export default function WarehousePage() {
  const queryClient = useQueryClient();
  const { user } = useAuthStore();
  const isAdmin = user?.role === 'ADMIN';
  const [showMovement, setShowMovement] = useState(false);
  const [showInvoice, setShowInvoice] = useState(false);
  const [showProduction, setShowProduction] = useState(false);
  const [productionItem, setProductionItem] = useState<{ warehouseId: string; stockItemId: string; quantity: string } | null>(null);
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'stock' | 'movements' | 'returns' | 'incoming'>('stock');
  const [showReturn, setShowReturn] = useState(false);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [selectedReturn, setSelectedReturn] = useState<any | null>(null);
  const [showWriteOffConfirm, setShowWriteOffConfirm] = useState(false);
  const [writeOffLoading, setWriteOffLoading] = useState(false);
  const { data: returns = [], isLoading: returnsLoading } = useQuery({
    queryKey: ['client-returns'],
    queryFn: () => api.get('/client-returns').then((r) => r.data),
    enabled: activeTab === 'returns',
  });

  const { data: stock = [], isLoading: stockLoading, refetch: refetchStock } = useQuery({
    queryKey: ['stock'],
    queryFn: () => api.get('/warehouses/stock/all').then((r) => r.data),
  });

  // Automatically picks up fresh data after EditStockItemModal saves
  const selectedWarehouse = useMemo(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    () => selectedWarehouseId ? (stock as any[]).find((w: any) => w.id === selectedWarehouseId) ?? null : null,
    [stock, selectedWarehouseId],
  );

  const { data: settings, refetch: refetchSettings } = useQuery({
    queryKey: ['settings'],
    queryFn: () => api.get('/settings').then((r) => r.data),
  });
  const bypassStock = settings?.bypassStock === 'true';

  const toggleBypass = async () => {
    await api.put('/settings', { bypassStock: bypassStock ? 'false' : 'true' });
    refetchSettings();
  };

  /* eslint-disable @typescript-eslint/no-explicit-any */
  const totalStats = stock.reduce(
    (acc: any, w: any) => {
      const kg = w.stockItems?.filter((i: any) => i.product.unit === 'кг').reduce((s: number, i: any) => s + Number(i.quantity), 0) || 0;
      const pcs = w.stockItems?.filter((i: any) => i.product.unit === 'шт').reduce((s: number, i: any) => s + Number(i.quantity), 0) || 0;
      const sum = w.stockItems?.reduce((s: number, i: any) => s + Number(i.quantity) * Number(i.pricePerKg ?? 0), 0) || 0;
      return { kg: acc.kg + kg, pcs: acc.pcs + pcs, sum: acc.sum + sum };
    },
    { kg: 0, pcs: 0, sum: 0 },
  );
  /* eslint-enable @typescript-eslint/no-explicit-any */

  const btnBase = 'text-sm px-3 py-1.5 rounded-lg border font-medium transition-colors';

  return (
    <div className="space-y-4">
      {/* ── Шапка ── */}
      <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-gray-200 bg-gradient-to-r from-blue-50/70 via-white to-white">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-blue-600 text-white flex items-center justify-center text-lg">🏭</div>
            <div>
              <h1 className="text-lg font-bold text-gray-900 leading-tight">Склади</h1>
              <p className="text-xs text-gray-500">Запаси, рухи та надходження продукції</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={toggleBypass} title="Перемкнути облік складу"
              className={`text-xs px-2.5 py-1.5 rounded-lg border font-semibold flex items-center gap-1.5 ${bypassStock ? 'border-red-300 bg-red-50 text-red-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${bypassStock ? 'bg-red-500' : 'bg-emerald-500'}`} />
              {bypassStock ? 'Склад відключено' : 'Склад активний'}
            </button>
            <span className="hidden sm:block w-px h-6 bg-gray-200" />
            <button onClick={() => setShowReturn(true)} className={`${btnBase} border-orange-200 bg-orange-50 text-orange-700 hover:bg-orange-100`}>↩ Повернення</button>
            <button onClick={() => setShowProduction(true)} className={`${btnBase} border-violet-200 bg-violet-50 text-violet-700 hover:bg-violet-100`}>⚙ Виробництво</button>
            {isAdmin && (
              <button onClick={() => setShowWriteOffConfirm(true)} className={`${btnBase} border-red-200 bg-red-50 text-red-700 hover:bg-red-100`}>Списати сировину</button>
            )}
            <button onClick={() => setShowInvoice(true)} className={`${btnBase} border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700 font-semibold`}>Накладна постачальника</button>
            <button onClick={() => setShowMovement(true)} className={`${btnBase} border-blue-600 bg-blue-600 text-white hover:bg-blue-700 font-semibold`}>+ Рух товару</button>
          </div>
        </div>
        <div className="grid grid-cols-3 divide-x divide-gray-200">
          <div className="px-4 py-2.5 border-l-4 border-l-blue-500">
            <div className={labelCls}>Складів</div>
            <div className="text-lg font-bold text-blue-700 tabular-nums">{stock.length}</div>
          </div>
          <div className="px-4 py-2.5 border-l-4 !border-l-cyan-500">
            <div className={labelCls}>Обсяг</div>
            <div className="text-lg font-bold text-cyan-700 tabular-nums truncate">
              {fmtQty(totalStats.kg, 'шт')} кг{totalStats.pcs > 0 ? ` · ${Math.round(totalStats.pcs)} шт` : ''}
            </div>
          </div>
          <div className="px-4 py-2.5 border-l-4 !border-l-emerald-500">
            <div className={labelCls}>Вартість (з ПДВ)</div>
            <div className="text-lg font-bold text-emerald-700 tabular-nums">{fmtUah(totalStats.sum)} ₴</div>
          </div>
        </div>
      </div>

      {/* ── Таби ── */}
      <div className="flex overflow-x-auto">
        <div className="flex rounded-lg border border-gray-300 overflow-hidden text-sm bg-white shrink-0">
          {[
            { value: 'stock', label: '📦 Залишки', on: 'bg-blue-600 text-white' },
            { value: 'incoming', label: '📥 Надходження', on: 'bg-emerald-600 text-white' },
            { value: 'movements', label: '📋 Рухи', on: 'bg-violet-600 text-white' },
            { value: 'returns', label: '↩ Повернення', on: 'bg-orange-500 text-white' },
          ].map((tab) => (
            <button key={tab.value} onClick={() => setActiveTab(tab.value as typeof activeTab)}
              className={`px-4 py-1.5 font-semibold transition-colors border-r last:border-r-0 border-gray-300 ${activeTab === tab.value ? tab.on : 'text-gray-600 hover:bg-gray-50'}`}>
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {activeTab === 'stock' && (
        stockLoading ? (
          <div className="text-center text-gray-400 py-16 text-sm">Завантаження...</div>
        ) : stock.length === 0 ? (
          <div className="text-center text-gray-400 py-16 text-sm border border-gray-200 rounded-xl bg-white">Немає даних про залишки</div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {/* eslint-disable @typescript-eslint/no-explicit-any */}
            {stock.map((warehouse: any) => {
              const wType = warehouse.type as WarehouseType;
              const items = (warehouse.stockItems || []).filter((i: any) => Number(i.quantity) > 0);
              const wTotalKg = items.filter((i: any) => i.product.unit === 'кг').reduce((s: number, i: any) => s + Number(i.quantity), 0);
              const wTotalPcs = items.filter((i: any) => i.product.unit === 'шт').reduce((s: number, i: any) => s + Number(i.quantity), 0);
              const totalSum = items.reduce((s: number, i: any) => s + Number(i.quantity) * Number(i.pricePerKg ?? 0), 0);
              const topItems = [...items].sort((a: any, b: any) => Number(b.quantity) - Number(a.quantity)).slice(0, 5);
              const th = warehouseTypeTheme[wType] ?? defaultTheme;
              return (
                <button key={warehouse.id} onClick={() => setSelectedWarehouseId(warehouse.id)}
                  className={`text-left bg-white rounded-xl border border-gray-200 border-t-4 ${th.bar} hover:shadow-md transition-shadow flex flex-col overflow-hidden`}>
                  <div className={`w-full flex items-start justify-between gap-2 px-4 pt-3 pb-2.5 border-b ${th.border} ${th.soft}`}>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-lg leading-none shrink-0">{warehouseTypeIcon[wType] ?? '🏭'}</span>
                        <h3 className={`font-semibold truncate ${th.text}`}>{warehouse.name}</h3>
                      </div>
                      <div className="text-xs text-gray-600 mt-0.5 pl-[26px]">{warehouseTypeLabel[wType]}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className={`font-bold tabular-nums text-sm ${th.text}`}>
                        {wTotalKg > 0 && `${fmtQty(wTotalKg)} кг`}
                        {wTotalKg > 0 && wTotalPcs > 0 && ' · '}
                        {wTotalPcs > 0 && `${Math.round(wTotalPcs)} шт`}
                        {wTotalKg === 0 && wTotalPcs === 0 && <span className="text-gray-400 font-normal">порожньо</span>}
                      </div>
                      {totalSum > 0 && <div className="text-xs font-semibold text-emerald-700 tabular-nums">{fmtUah(totalSum)} ₴</div>}
                    </div>
                  </div>
                  <div className="w-full px-4 py-2 flex-1">
                    {!items.length ? (
                      <div className="text-xs text-gray-400 py-3">Немає залишків</div>
                    ) : (
                      <table className="w-full text-sm table-fixed">
                        <tbody className="divide-y divide-gray-50">
                          {topItems.map((item: any) => (
                            <tr key={item.id}>
                              <td className="py-1 pr-2 text-gray-700 truncate">{item.product.name}</td>
                              <td className="py-1 pr-2 w-10"><FormTag form={item.form} /></td>
                              <td className="py-1 text-right font-semibold text-gray-900 tabular-nums whitespace-nowrap w-28">
                                {fmtQty(Number(item.quantity), item.product.unit)} <span className="text-gray-400 font-normal text-xs">{item.product.unit}</span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                  <div className="w-full px-4 py-2 border-t border-gray-100 text-xs text-gray-500 flex justify-between">
                    <span>{items.length} {items.length === 1 ? 'партія' : 'партій'}</span>
                    <span className={`font-semibold ${th.text}`}>Деталі →</span>
                  </div>
                </button>
              );
            })}
            {/* eslint-enable @typescript-eslint/no-explicit-any */}
          </div>
        )
      )}

      {activeTab === 'incoming' && <MovementsList mode="incoming" warehouses={stock} />}
      {activeTab === 'movements' && <MovementsList mode="movements" warehouses={stock} />}

      {activeTab === 'returns' && (
        returnsLoading ? (
          <div className="text-center text-gray-400 py-12 text-sm">Завантаження...</div>
        ) : returns.length === 0 ? (
          <div className="text-center text-gray-400 py-12 text-sm border border-gray-200 rounded-xl bg-white">Повернень ще не було</div>
        ) : (
          <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            {/* eslint-disable @typescript-eslint/no-explicit-any */}
            {/* Мобільний вид */}
            <div className="sm:hidden divide-y divide-gray-100">
              {returns.map((ret: any) => {
                const totalQty = ret.items.reduce((s: number, i: any) => s + Number(i.totalQty), 0);
                const goodQty = ret.items.reduce((s: number, i: any) => s + Number(i.goodQty), 0);
                const wasteQty = ret.items.reduce((s: number, i: any) => s + Number(i.wasteQty), 0);
                return (
                  <div key={ret.id} className="px-3 py-2.5 active:bg-gray-50 cursor-pointer" onClick={() => setSelectedReturn(ret)}>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-medium text-gray-900 text-sm">{ret.client?.name}</div>
                        {ret.deliveryPoint && <div className="text-xs text-gray-500">{ret.deliveryPoint.name}</div>}
                      </div>
                      <ReturnStatus resolved={!!ret.resolvedAt} />
                    </div>
                    <div className="text-xs text-gray-500 mt-1 tabular-nums">
                      Всього {fmtQty(totalQty)} кг · добра {fmtQty(goodQty)} кг{wasteQty > 0 && <span className="text-red-600"> · утиль {fmtQty(wasteQty)} кг</span>} · {fmtDate(ret.createdAt)}
                    </div>
                  </div>
                );
              })}
            </div>
            {/* Десктопний вид */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 border-b border-gray-200">
                  <tr className="text-left">
                    <th className={thCls}>Дата</th>
                    <th className={thCls}>Клієнт</th>
                    <th className={thCls}>Магазин</th>
                    <th className={thCls}>Продукція</th>
                    <th className={`${thCls} text-right`}>Всього</th>
                    <th className={`${thCls} text-right`}>Добра</th>
                    <th className={`${thCls} text-right`}>Утиль</th>
                    <th className={thCls}>Статус</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {returns.map((ret: any) => {
                    const waste = ret.items.reduce((s: number, i: any) => s + Number(i.wasteQty), 0);
                    return (
                      <tr key={ret.id} className="hover:bg-gray-50 cursor-pointer" onClick={() => setSelectedReturn(ret)}>
                        <td className="px-3 py-2 text-gray-500 whitespace-nowrap tabular-nums">{fmtDate(ret.createdAt)}</td>
                        <td className="px-3 py-2 font-medium text-gray-900">{ret.client?.name}</td>
                        <td className="px-3 py-2 text-gray-600">{ret.deliveryPoint?.name || <span className="text-gray-300">—</span>}</td>
                        <td className="px-3 py-2 text-blue-700">
                          {ret.items.map((item: any) => <div key={item.id}>{item.product.name}</div>)}
                        </td>
                        <td className="px-3 py-2 text-right text-gray-900 tabular-nums whitespace-nowrap">{fmtQty(ret.items.reduce((s: number, i: any) => s + Number(i.totalQty), 0))} кг</td>
                        <td className="px-3 py-2 text-right font-semibold text-emerald-700 tabular-nums whitespace-nowrap">{fmtQty(ret.items.reduce((s: number, i: any) => s + Number(i.goodQty), 0))} кг</td>
                        <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{waste > 0 ? <span className="text-red-600">{fmtQty(waste)} кг</span> : <span className="text-gray-300">—</span>}</td>
                        <td className="px-3 py-2"><ReturnStatus resolved={!!ret.resolvedAt} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {/* eslint-enable @typescript-eslint/no-explicit-any */}
          </div>
        )
      )}

      {selectedWarehouse && (
        <WarehouseModal warehouse={selectedWarehouse} onClose={() => setSelectedWarehouseId(null)}
          onMovement={() => { setSelectedWarehouseId(null); setShowMovement(true); }}
          onProduction={(item) => { setSelectedWarehouseId(null); setProductionItem(item); setShowProduction(true); }} />
      )}
      {showMovement && (
        <MovementModal onClose={() => { setShowMovement(false); refetchStock(); }} />
      )}
      {showInvoice && (
        <SupplierInvoiceModal onClose={() => { setShowInvoice(false); refetchStock(); }} />
      )}
      {showProduction && (
        <ProductionModal
          initialItem={productionItem ?? undefined}
          onClose={() => { setShowProduction(false); setProductionItem(null); refetchStock(); }} />
      )}
      {showReturn && (
        <ReturnModal onClose={() => { setShowReturn(false); refetchStock(); }} />
      )}

      {selectedReturn && (
        <ReturnDetailsModal
          ret={selectedReturn}
          onClose={() => setSelectedReturn(null)}
          onUpdated={() => queryClient.invalidateQueries({ queryKey: ['client-returns'] })}
        />
      )}

      {showWriteOffConfirm && (() => {
        type RawStockItem = { id: string; quantity: string; product: { name: string; unit?: string }; supplier: { name: string } | null };
        type RawWarehouse = { type: string; name: string; stockItems: RawStockItem[] };
        type RawItem = RawStockItem & { warehouseName: string };
        const rawItems: RawItem[] = (stock as RawWarehouse[])
          .flatMap(w => (w.stockItems ?? []).filter(i => Number(i.quantity) > 0).map(i => ({ ...i, warehouseName: w.name })));

        const handleWriteOff = async () => {
          setWriteOffLoading(true);
          try {
            await api.post('/warehouses/writeoff-all-raw', { note: 'Повне списання сировини' });
            setShowWriteOffConfirm(false);
            refetchStock();
            queryClient.invalidateQueries({ queryKey: ['movements'] });
          } finally {
            setWriteOffLoading(false);
          }
        };

        return (
          <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50 p-0 sm:p-4">
            <div className="bg-white rounded-t-2xl sm:rounded-xl shadow-xl w-full sm:max-w-lg">
              <div className="px-5 pt-4 pb-3 border-b border-gray-200 flex items-start justify-between">
                <div>
                  <h2 className="font-bold text-gray-900">Списати всю сировину</h2>
                  <p className="text-xs text-red-600 mt-0.5">Спишуться всі залишки з усіх активних складів</p>
                </div>
                <button onClick={() => setShowWriteOffConfirm(false)} className="w-8 h-8 flex items-center justify-center rounded-md hover:bg-gray-100 text-gray-400 text-xl shrink-0">×</button>
              </div>

              <div className="px-5 py-2 max-h-72 overflow-y-auto">
                {rawItems.length === 0 ? (
                  <p className="text-gray-400 text-sm text-center py-6">Залишків на складах немає</p>
                ) : (
                  <table className="w-full text-sm">
                    <tbody className="divide-y divide-gray-100">
                      {rawItems.map((item) => (
                        <tr key={item.id}>
                          <td className="py-2 pr-2">
                            <div className="font-medium text-gray-900">{item.product.name}</div>
                            <div className="text-xs text-gray-500">{item.warehouseName}{item.supplier ? ` · ${item.supplier.name}` : ''}</div>
                          </td>
                          <td className="py-2 text-right font-semibold text-red-600 tabular-nums whitespace-nowrap">−{fmtQty(Number(item.quantity), item.product.unit)} {item.product.unit || 'кг'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              <div className="px-5 pb-5 pt-3 border-t border-gray-200 flex gap-2">
                <button onClick={() => setShowWriteOffConfirm(false)}
                  className="flex-1 border border-gray-300 text-gray-700 text-sm py-2.5 rounded-lg hover:bg-gray-50 font-medium">
                  Скасувати
                </button>
                <button onClick={handleWriteOff} disabled={writeOffLoading || rawItems.length === 0}
                  className="flex-1 bg-red-600 text-white text-sm py-2.5 rounded-lg hover:bg-red-700 disabled:opacity-50 font-semibold">
                  {writeOffLoading ? '...' : `Списати ${rawItems.length} позицій`}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

/* eslint-disable @typescript-eslint/no-explicit-any */
import { useState } from 'react';
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import api from '@/api/axios';
import { useAuthStore } from '@/store/auth';
import { Order, Form } from '@/types';
import { r2, addVat, parseOrderNum } from '@/utils/finance';
import { CarrierSelect } from '@/components/CarrierSelect';

// Інспектор і бухгалтер бачать виключно Форму 1 (сервер теж це примушує)
const isForm1OnlyRole = (role?: string) => role === 'INSPECTOR' || role === 'ACCOUNTANT';

function FormBadge({ form }: { form: Form }) {
  return (
    <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
      form === 'FORM_1' ? 'bg-blue-100 text-blue-700' : 'bg-orange-100 text-orange-700'
    }`}>
      {form === 'FORM_1' ? 'Ф1' : 'Ф2'}
    </span>
  );
}

const STATUS_LABEL: Record<string, string> = {
  DRAFT: 'Чернетка', PENDING: 'Очікує', IN_PROGRESS: 'В роботі', DONE: 'Виконано', CANCELLED: 'Скасовано',
};
const STATUS_COLOR: Record<string, string> = {
  DRAFT: 'bg-slate-100 text-slate-600',
  PENDING: 'bg-gray-100 text-gray-600',
  IN_PROGRESS: 'bg-yellow-100 text-yellow-700',
  DONE: 'bg-green-100 text-green-700',
  CANCELLED: 'bg-red-100 text-red-600',
};

// Виключені (видалені з заявки) позиції не входять ні в накладну, ні в суму
function activeItems(items: Order['items']): Order['items'] {
  return items.filter((i) => !i.isExcluded);
}

// Сума рядка без ПДВ — так само, як у PDF-накладній і в розрахунках (r2 на кожен рядок)
function lineNoVat(i: Order['items'][number]): number {
  if (i.product.unit === 'шт' && !i.actualWeight) return 0;
  return r2(Number(i.actualWeight ?? i.plannedWeight) * Number(i.pricePerKg ?? 0));
}

// Сума заявки без ПДВ; з ПДВ = addVat(сума) — як у накладній
function calcOrderTotal(items: Order['items']): number {
  return r2(activeItems(items).reduce((s, i) => s + lineNoVat(i), 0));
}

function calcOrderWeight(items: Order['items']): number {
  return activeItems(items).reduce((s, i) => s + Number(i.actualWeight ?? i.plannedWeight), 0);
}

// ─── WeightsEditModal ─────────────────────────────────────────────────────────
function WeightsEditModal({ order, onClose, onSaved }: {
  order: Order; onClose: () => void; onSaved: (updated: Order) => void;
}) {
  const queryClient = useQueryClient();
  const items = activeItems(order.items);
  const [weights, setWeights] = useState<Record<string, string>>(
    Object.fromEntries(items.map((i) => [i.id, i.actualWeight ? String(i.actualWeight) : ''])),
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const extOrd = order as Order & { numberForm?: number; numberSuffix?: string };
  const displayNumber = String(extOrd.numberForm ?? order.number) + (extOrd.numberSuffix ?? '');
  const totalPlanned = items.reduce((s, i) => s + Number(i.plannedWeight), 0);
  const totalActual = items.reduce((s, i) => s + (Number(weights[i.id]) || 0), 0);
  const totalUnit = items.length > 0 && items.every(i => i.product.unit === items[0].product.unit) ? items[0].product.unit : 'кг';
  const totalSum = items.reduce((s, i) => {
    if (i.product.unit === 'шт' && !weights[i.id]) return s;
    return s + r2((Number(weights[i.id]) || 0) * Number(i.pricePerKg ?? 0));
  }, 0);

  const handleSave = async () => {
    setLoading(true); setError('');
    try {
      const payload = items.filter((i) => weights[i.id] !== '').map((i) => ({ itemId: i.id, actualWeight: Number(weights[i.id]) }));
      const res = await api.patch(`/orders/${order.id}/items`, { items: payload });
      queryClient.invalidateQueries({ queryKey: ['archive'] });
      onSaved(res.data); onClose();
    } catch (e: any) {
      setError(e.response?.data?.message || 'Помилка збереження');
    } finally { setLoading(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[60] p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b shrink-0 flex items-start justify-between">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-bold text-gray-800 text-lg">Редагування ваги — №{displayNumber}</h2>
              <FormBadge form={order.form} />
            </div>
            <p className="text-sm text-gray-500 mt-0.5">{order.client.name}</p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-2xl leading-none">×</button>
        </div>
        <div className="p-5 overflow-y-auto flex-1 space-y-3">
          {items.map((item) => {
            const planned = Number(item.plannedWeight);
            const actual = Number(weights[item.id]) || 0;
            const diff = actual - planned;
            const diffPct = planned > 0 ? (diff / planned) * 100 : 0;
            const hasValue = weights[item.id] !== '';
            const price = Number(item.pricePerKg ?? 0);
            const cardColor = hasValue
              ? Math.abs(diffPct) <= 2 ? 'border-green-200 bg-green-50'
              : Math.abs(diffPct) <= 5 ? 'border-yellow-200 bg-yellow-50'
              : 'border-red-200 bg-red-50'
              : 'border-gray-200 bg-gray-50';
            return (
              <div key={item.id} className={`rounded-xl border p-4 transition-all ${cardColor}`}>
                <div className="flex items-center justify-between mb-3">
                  <span className="font-bold text-gray-800 text-sm">{item.product.name}</span>
                  {price > 0 && hasValue && actual > 0 && (
                    <span className="text-xs font-bold text-green-600">{(actual * price).toFixed(2)} ₴</span>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <div className="flex-1">
                    <div className="text-[10px] text-gray-400 font-semibold uppercase tracking-wide mb-1">Планова</div>
                    <div className="bg-white/80 border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-600 text-right">{planned.toFixed(3)}</div>
                  </div>
                  <div className="text-gray-300 text-lg shrink-0 mt-4">→</div>
                  <div className="flex-1">
                    <div className="text-[10px] text-gray-400 font-semibold uppercase tracking-wide mb-1">Фактична</div>
                    <input type="number" step="0.001" min="0" value={weights[item.id]}
                      onChange={(e) => setWeights((prev) => ({ ...prev, [item.id]: e.target.value }))}
                      onWheel={(e) => e.currentTarget.blur()}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm text-right focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white" />
                  </div>
                  <div className="text-xs text-gray-400 shrink-0 mt-5">{item.product.unit}</div>
                </div>
                {hasValue && actual > 0 && (
                  <div className="flex items-center justify-between mt-2.5 pt-2 border-t border-white/60">
                    <span className="text-xs text-gray-500">Відхилення:</span>
                    <span className={`text-xs font-bold ${Math.abs(diffPct) <= 2 ? 'text-green-600' : Math.abs(diffPct) <= 5 ? 'text-yellow-600' : 'text-red-600'}`}>
                      {diff > 0 ? '+' : ''}{diff.toFixed(3)} {item.product.unit} ({diffPct > 0 ? '+' : ''}{diffPct.toFixed(1)}%)
                    </span>
                  </div>
                )}
              </div>
            );
          })}
          {error && <div className="text-red-500 text-sm bg-red-50 border border-red-100 px-3 py-2.5 rounded-xl">⚠️ {error}</div>}
        </div>
        <div className="px-5 pt-3 pb-2 shrink-0">
          <div className="bg-gray-50 border border-gray-100 rounded-xl p-3 grid grid-cols-2 gap-3 text-center">
            <div><div className="text-[10px] text-gray-400 uppercase tracking-wide mb-0.5">План</div><div className="font-bold text-sm text-gray-700">{totalPlanned.toFixed(3)} {totalUnit}</div></div>
            <div><div className="text-[10px] text-gray-400 uppercase tracking-wide mb-0.5">Факт</div><div className={`font-bold text-sm ${totalActual > 0 ? 'text-blue-600' : 'text-gray-400'}`}>{totalActual.toFixed(3)} {totalUnit}</div></div>
          </div>
          {totalSum > 0 && <div className="mt-2 text-right text-sm"><span className="text-gray-500">Сума (з ПДВ): </span><span className="font-bold text-green-600">{addVat(totalSum).toFixed(2)} ₴</span></div>}
        </div>
        <div className="px-5 pb-5 border-t pt-4 flex gap-2 shrink-0">
          <button onClick={() => setWeights(Object.fromEntries(items.map((i) => [i.id, String(i.plannedWeight)])))}
            className="border border-gray-200 text-gray-600 text-sm px-3 py-2.5 rounded-xl hover:bg-gray-50 whitespace-nowrap">= План</button>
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

// ─── OrderDetailsModal ────────────────────────────────────────────────────────
function OrderDetailsModal({ order, onClose, onEditWeights, onEdit, onDelete, userRole }: {
  order: Order; onClose: () => void; onEditWeights: (order: Order) => void; onEdit: (order: Order) => void; onDelete?: (id: string) => void; userRole: string;
}) {
  const queryClient = useQueryClient();
  const [printed, setPrinted] = useState(!!(order as any).printedAt);
  const [printLoading, setPrintLoading] = useState(false);
  const extOrdDet = order as Order & { numberForm?: number; numberSuffix?: string; deliveryPoint?: { name: string; address?: string } };
  const deliveryPoint = extOrdDet.deliveryPoint;
  const displayNumber = String(extOrdDet.numberForm ?? order.number) + (extOrdDet.numberSuffix ?? '');
  const items = activeItems(order.items);
  const excludedCount = order.items.length - items.length;
  const total = calcOrderTotal(order.items);
  const totalWithVat = addVat(total);
  const vatAmount = r2(totalWithVat - total);
  const totalWeight = calcOrderWeight(order.items);
  const totalPlanned = items.reduce((s, i) => s + Number(i.plannedWeight), 0);

  const handlePrint = async (type: 'ttn' | 'quality' | 'invoice' | 'all') => {
    setPrintLoading(true);
    try {
      const r = await api.get(`/documents/order/${order.id}/${type}`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([r.data], { type: 'application/pdf' }));
      window.open(url, '_blank');
      setTimeout(() => window.URL.revokeObjectURL(url), 60000);
      if (!printed) { await api.patch(`/orders/${order.id}/printed`); setPrinted(true); queryClient.invalidateQueries({ queryKey: ['archive'] }); }
    } catch { alert('Помилка генерації документу'); }
    finally { setPrintLoading(false); }
  };

  const canPrint = userRole === 'ADMIN' && order.status === 'DONE';

  const buttons = (
    <>
      {canPrint && (
        <>
          <button onClick={() => handlePrint('all')} disabled={printLoading}
            className="w-full bg-green-600 text-white text-sm px-3 py-2.5 rounded-xl hover:bg-green-700 disabled:opacity-50 font-bold">
            🖨️ {printLoading ? 'Генерую...' : 'Все (5 стор.)'}
          </button>
          <div className="grid grid-cols-3 gap-2">
            {[{ type: 'invoice' as const, label: '📄 Накладна', cls: 'bg-blue-600 hover:bg-blue-700' },
              { type: 'ttn' as const, label: '🚚 ТТН', cls: 'bg-gray-600 hover:bg-gray-700' },
              { type: 'quality' as const, label: '✅ Якісне', cls: 'bg-gray-600 hover:bg-gray-700' }].map((btn) => (
              <button key={btn.type} onClick={() => handlePrint(btn.type)} disabled={printLoading}
                className={`${btn.cls} text-white text-xs px-2 py-2.5 rounded-xl disabled:opacity-50 font-semibold`}>{btn.label}</button>
            ))}
          </div>
          <button onClick={() => onEdit(order)}
            className="w-full border border-blue-200 text-blue-700 text-sm px-3 py-2.5 rounded-xl hover:bg-blue-50 font-semibold">✏️ Редагувати</button>
          <button onClick={() => onEditWeights(order)}
            className="w-full border border-yellow-200 text-yellow-700 text-sm px-3 py-2.5 rounded-xl hover:bg-yellow-50 font-semibold">⚖️ Фактична вага</button>
          <div className="border-t border-gray-200" />
        </>
      )}
      {userRole === 'ADMIN' && onDelete && (
        <button onClick={() => onDelete(order.id)}
          className="w-full border border-red-300 text-red-600 text-sm px-3 py-2.5 rounded-xl hover:bg-red-50 font-semibold">🗑 Видалити</button>
      )}
      <button onClick={onClose} className="w-full border border-gray-200 text-gray-600 text-sm px-3 py-2.5 rounded-xl hover:bg-gray-50">Закрити</button>
    </>
  );

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-2 sm:p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[95vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b shrink-0">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-bold text-gray-800 text-xl">№{displayNumber}</h2>
                <FormBadge form={order.form} />
                <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${STATUS_COLOR[order.status]}`}>
                  {STATUS_LABEL[order.status]}
                </span>
                {printed && <span className="text-[10px] px-2 py-0.5 rounded-full bg-purple-100 text-purple-700 font-bold">✓ Роздруковано</span>}
              </div>
              <div className="text-sm text-gray-600 mt-0.5 font-medium">{order.client.name}</div>
              {deliveryPoint && (
                <div className="flex items-center gap-1 text-[10px] text-gray-500 mt-0.5">
                  <span>📍</span><span className="font-semibold text-gray-700">{deliveryPoint.name}</span>
                </div>
              )}
            </div>
            <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-2xl leading-none shrink-0">×</button>
          </div>
        </div>

        {/* Body: two columns on desktop */}
        <div className="flex flex-col md:flex-row flex-1 overflow-hidden min-h-0">
          {/* Left: order content */}
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {order.driverName && <div className="bg-gray-50 border border-gray-100 rounded-xl p-2.5"><div className="text-xs text-gray-400 mb-0.5">Водій</div><div className="text-sm font-semibold text-gray-700 truncate">🚗 {order.driverName}</div></div>}
              {order.carNumber && <div className="bg-gray-50 border border-gray-100 rounded-xl p-2.5"><div className="text-xs text-gray-400 mb-0.5">Авто</div><div className="text-sm font-semibold text-gray-700">🚛 {order.carNumber}</div></div>}
              {order.createdBy && <div className="bg-gray-50 border border-gray-100 rounded-xl p-2.5"><div className="text-xs text-gray-400 mb-0.5">Створив</div><div className="text-sm font-semibold text-gray-700 truncate">{order.createdBy.name}</div></div>}
              {order.completedAt && <div className="bg-green-50 border border-green-100 rounded-xl p-2.5"><div className="text-xs text-green-500 mb-0.5">Виконано</div><div className="text-sm font-semibold text-green-700">{new Date(order.completedAt).toLocaleDateString('uk-UA')}</div></div>}
            </div>
            <div>
              <div className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-2">Позиції</div>
              <div className="border border-gray-200 rounded-xl overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 border-b border-gray-200">
                    <tr className="text-left text-xs text-gray-400">
                      <th className="px-3 py-2.5 font-semibold">Товар</th>
                      <th className="px-3 py-2.5 font-semibold text-right">План</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Факт</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Ціна без ПДВ</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Сума без ПДВ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {items.map((item) => {
                      const price = Number(item.pricePerKg ?? 0);
                      const planned = Number(item.plannedWeight);
                      const canCalcPrice = item.product.unit !== 'шт' || !!item.actualWeight;
                      const diff = item.actualWeight ? Number(item.actualWeight) - planned : null;
                      const diffPct = diff !== null && planned > 0 ? (diff / planned) * 100 : null;
                      const line = lineNoVat(item);
                      const lineTotal = canCalcPrice && line > 0 ? line : null;
                      return (
                        <tr key={item.id} className="hover:bg-gray-50/50">
                          <td className="px-3 py-2.5 font-semibold text-gray-800 text-xs">{item.product.name}</td>
                          <td className="px-3 py-2.5 text-right text-gray-400 text-xs">{planned.toFixed(3)}</td>
                          <td className="px-3 py-2.5 text-right">
                            {item.actualWeight ? (
                              <span className="font-semibold text-gray-800 text-xs">
                                {Number(item.actualWeight).toFixed(3)}
                                {diffPct !== null && <span className={`ml-1 ${Math.abs(diffPct) <= 2 ? 'text-green-500' : Math.abs(diffPct) <= 5 ? 'text-yellow-500' : 'text-red-500'}`}>({diffPct > 0 ? '+' : ''}{diffPct.toFixed(1)}%)</span>}
                              </span>
                            ) : <span className="text-gray-400 text-xs">—</span>}
                          </td>
                          <td className="px-3 py-2.5 text-right text-gray-500 text-xs">{canCalcPrice && price > 0 ? `${price.toFixed(2)} ₴` : '—'}</td>
                          <td className="px-3 py-2.5 text-right font-bold text-gray-800 text-xs">{lineTotal != null ? `${lineTotal.toFixed(2)} ₴` : '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="bg-gray-50 border-t border-gray-200 text-xs">
                    <tr className="font-semibold text-gray-700">
                      <td className="px-3 py-2">Разом без ПДВ</td>
                      <td className="px-3 py-2 text-right text-gray-400 font-normal tabular-nums">{totalPlanned.toFixed(3)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{totalWeight.toFixed(3)}</td>
                      <td className="px-3 py-2" />
                      <td className="px-3 py-2 text-right tabular-nums">{total.toFixed(2)} ₴</td>
                    </tr>
                    <tr className="text-gray-500">
                      <td className="px-3 py-1.5" colSpan={4}>ПДВ 20%</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{vatAmount.toFixed(2)} ₴</td>
                    </tr>
                    <tr className="font-bold text-gray-900 border-t border-gray-200">
                      <td className="px-3 py-2.5 text-sm" colSpan={4}>Всього з ПДВ</td>
                      <td className="px-3 py-2.5 text-right text-sm tabular-nums">{totalWithVat.toFixed(2)} ₴</td>
                    </tr>
                  </tfoot>
                </table>
                {excludedCount > 0 && (
                  <div className="px-3 py-2 text-[11px] text-gray-400 border-t border-gray-100">
                    Виключено з накладної позицій: {excludedCount} (не враховано в сумі)
                  </div>
                )}
              </div>
            </div>
            {order.note && (
              <div className="bg-amber-50 border border-amber-100 rounded-xl px-4 py-3">
                <div className="text-xs font-bold text-amber-500 mb-0.5">Примітка</div>
                <div className="text-sm text-gray-700">{order.note}</div>
              </div>
            )}
            <div className="md:hidden pt-4 border-t space-y-2">
              {buttons}
            </div>
          </div>

          {/* Right: action buttons */}
          <div className="hidden md:flex md:flex-col md:w-52 shrink-0 md:border-l border-gray-200 p-4 gap-2 bg-gray-50/50">
            {canPrint && (
              <>
                <button onClick={() => handlePrint('all')} disabled={printLoading}
                  className="w-full bg-green-600 text-white text-sm px-3 py-2.5 rounded-xl hover:bg-green-700 disabled:opacity-50 font-bold text-center">
                  🖨️ {printLoading ? 'Генерую...' : 'Все (5 стор.)'}
                </button>
                {[{ type: 'invoice' as const, label: '📄 Накладна', cls: 'bg-blue-600 hover:bg-blue-700' },
                  { type: 'ttn' as const, label: '🚚 ТТН', cls: 'bg-gray-600 hover:bg-gray-700' },
                  { type: 'quality' as const, label: '✅ Якісне', cls: 'bg-gray-600 hover:bg-gray-700' }].map((btn) => (
                  <button key={btn.type} onClick={() => handlePrint(btn.type)} disabled={printLoading}
                    className={`w-full ${btn.cls} text-white text-sm px-3 py-2.5 rounded-xl disabled:opacity-50 font-semibold`}>{btn.label}</button>
                ))}
                <div className="border-t border-gray-200 my-1" />
                <button onClick={() => onEdit(order)}
                  className="w-full border border-blue-200 text-blue-700 text-sm px-3 py-2.5 rounded-xl hover:bg-blue-50 font-semibold">
                  ✏️ Редагувати
                </button>
                <button onClick={() => onEditWeights(order)}
                  className="w-full border border-yellow-200 text-yellow-700 text-sm px-3 py-2.5 rounded-xl hover:bg-yellow-50 font-semibold">
                  ⚖️ Фактична вага
                </button>
              </>
            )}
            {userRole === 'ADMIN' && onDelete && (
              <button onClick={() => onDelete(order.id)}
                className="w-full border border-red-300 text-red-600 text-sm px-3 py-2.5 rounded-xl hover:bg-red-50 font-semibold">
                🗑 Видалити
              </button>
            )}
            <div className="flex-1" />
            <button onClick={onClose} className="w-full border border-gray-200 text-gray-600 text-sm px-3 py-2.5 rounded-xl hover:bg-gray-50">
              Закрити
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Date helpers ─────────────────────────────────────────────────────────────
function localDateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function ShortcutBar({ setFrom, setTo, accent = 'emerald' }: {
  setFrom: (v: string) => void; setTo: (v: string) => void; accent?: 'emerald' | 'blue' | 'slate';
}) {
  const n = new Date();
  const colors = accent === 'blue'
    ? 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100 active:bg-blue-200'
    : accent === 'slate'
      ? 'bg-white text-gray-600 border-gray-300 hover:bg-gray-100 active:bg-gray-200'
      : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100 active:bg-emerald-200';
  const shortcuts = [
    { label: 'Сьогодні', apply: () => { const d = localDateStr(n); setFrom(d); setTo(d); } },
    { label: 'Цей місяць', apply: () => { setFrom(localDateStr(new Date(n.getFullYear(), n.getMonth(), 1))); setTo(localDateStr(new Date(n.getFullYear(), n.getMonth() + 1, 0))); } },
    { label: 'Минулий місяць', apply: () => { setFrom(localDateStr(new Date(n.getFullYear(), n.getMonth() - 1, 1))); setTo(localDateStr(new Date(n.getFullYear(), n.getMonth(), 0))); } },
    { label: 'Цей рік', apply: () => { setFrom(`${n.getFullYear()}-01-01`); setTo(`${n.getFullYear()}-12-31`); } },
  ];
  return (
    <div className="flex flex-wrap gap-1.5">
      {shortcuts.map(s => (
        <button key={s.label} onClick={s.apply}
          className={`text-xs px-3 py-1.5 rounded-full border font-medium transition-colors ${colors}`}>
          {s.label}
        </button>
      ))}
    </div>
  );
}

// ─── RegistryTab ──────────────────────────────────────────────────────────────
function RegistryTab() {
  const { user } = useAuthStore();
  const isInspector = user?.role === 'INSPECTOR';
  const form1Only = isForm1OnlyRole(user?.role);
  const now = new Date();
  const [from, setFrom] = useState(localDateStr(new Date(now.getFullYear(), now.getMonth(), 1)));
  const [to, setTo] = useState(localDateStr(new Date(now.getFullYear(), now.getMonth() + 1, 0)));
  const [formFilter, setFormFilter] = useState('');
  const [fopFilter, setFopFilter] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [printLoading, setPrintLoading] = useState(false);

  const { data: fopsData } = useQuery({
    queryKey: ['fops'],
    queryFn: () => api.get('/fops').then(r => r.data),
    enabled: !isInspector,
  });
  const fops: any[] = fopsData ?? [];

  // Реєстр накладних = реєстр ЗАМОВЛЕНЬ (продажів), не накладних постачальника
  const { data, isLoading } = useQuery({
    queryKey: ['orders-registry', from, to, formFilter, fopFilter, form1Only],
    queryFn: () => api.get('/orders/reports/registry', {
      params: {
        from,
        to,
        ...(form1Only ? { form: 'FORM_1' } : formFilter && { form: formFilter }),
        ...(!isInspector && fopFilter && { fopId: fopFilter }),
      },
    }).then(r => r.data),
    enabled: !!(from && to),
  });

  const handlePrint = async () => {
    setPrintLoading(true);
    try {
      const params = new URLSearchParams({ from, to });
      const effectiveForm = form1Only ? 'FORM_1' : formFilter;
      if (effectiveForm) params.append('form', effectiveForm);
      if (!isInspector && fopFilter) params.append('fopId', fopFilter);
      const r = await api.get(`/documents/reports/registry?${params}`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([r.data], { type: 'application/pdf' }));
      window.open(url, '_blank');
      setTimeout(() => window.URL.revokeObjectURL(url), 60000);
    } catch { alert('Помилка генерації'); }
    finally { setPrintLoading(false); }
  };

  const rows: any[] = data?.rows ?? [];

  return (
    <div className="space-y-4">
      <div className="bg-gradient-to-br from-blue-50 to-indigo-50 rounded-2xl border border-blue-100 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <ShortcutBar setFrom={setFrom} setTo={setTo} accent="blue" />
          {!isInspector && (
            <button onClick={() => setShowFilters(v => !v)}
              className="text-xs text-blue-600 border border-blue-200 px-3 py-1.5 rounded-full hover:bg-blue-100 font-medium shrink-0">
              {showFilters ? '▲ Фільтри' : '▼ Фільтри'}
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="bg-white rounded-xl border border-blue-200 px-3 py-2">
            <div className="text-[10px] text-blue-600 font-semibold uppercase tracking-wide mb-1">Від</div>
            <input type="date" value={from} onChange={e => setFrom(e.target.value)} className="w-full text-sm text-gray-800 focus:outline-none bg-transparent" />
          </div>
          <div className="bg-white rounded-xl border border-blue-200 px-3 py-2">
            <div className="text-[10px] text-blue-600 font-semibold uppercase tracking-wide mb-1">До</div>
            <input type="date" value={to} onChange={e => setTo(e.target.value)} className="w-full text-sm text-gray-800 focus:outline-none bg-transparent" />
          </div>
        </div>
        {showFilters && !isInspector && (
          <div className="grid grid-cols-2 gap-2">
            {!form1Only && (
            <div className="bg-white rounded-xl border border-blue-200 px-3 py-2">
              <div className="text-[10px] text-blue-600 font-semibold uppercase tracking-wide mb-1">Форма</div>
              <select value={formFilter} onChange={e => setFormFilter(e.target.value)} className="w-full text-sm text-gray-800 focus:outline-none bg-transparent">
                <option value="">Всі форми</option>
                <option value="FORM_1">Ф1 (безнал)</option>
                <option value="FORM_2">Ф2 (готівка)</option>
              </select>
            </div>
            )}
            <div className="bg-white rounded-xl border border-blue-200 px-3 py-2">
              <div className="text-[10px] text-blue-600 font-semibold uppercase tracking-wide mb-1">ФОП</div>
              <select value={fopFilter} onChange={e => setFopFilter(e.target.value)} className="w-full text-sm text-gray-800 focus:outline-none bg-transparent">
                <option value="">Всі ФОПи</option>
                <option value="none">Без ФОПа</option>
                {fops.map((f: any) => (
                  <option key={f.id} value={f.id}>{f.name}</option>
                ))}
              </select>
            </div>
          </div>
        )}
        <div className="flex items-center justify-between pt-1">
          <div className="text-sm text-blue-700 font-medium">
            {rows.length > 0 && <span>{rows.length} накладних</span>}
            {data?.grandWithVat > 0 && <span className="ml-2 font-bold">{Number(data.grandWithVat).toFixed(2)} ₴</span>}
          </div>
          <button onClick={handlePrint} disabled={!from || !to || printLoading}
            className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm rounded-xl hover:bg-blue-700 disabled:opacity-40 font-semibold shadow-sm">
            🖨️ {printLoading ? 'Завантаження...' : 'Реєстр PDF'}
          </button>
        </div>
      </div>

      {isLoading ? (
        <div className="text-center text-gray-400 py-12">Завантаження...</div>
      ) : rows.length === 0 ? (
        <div className="text-center text-gray-400 py-12 border-2 border-dashed border-gray-200 rounded-xl">
          <div className="text-3xl mb-2">📋</div>
          <div className="text-sm">Накладних не знайдено за обраний період</div>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr className="text-left text-xs text-gray-500">
                  <th className="px-4 py-3 font-semibold">Дата</th>
                  <th className="px-4 py-3 font-semibold">№ накл.</th>
                  <th className="px-4 py-3 font-semibold">Клієнт</th>
                  <th className="px-4 py-3 font-semibold">Форма</th>
                  {!fopFilter && <th className="px-4 py-3 font-semibold">ФОП</th>}
                  <th className="px-4 py-3 font-semibold text-right">Без ПДВ</th>
                  <th className="px-4 py-3 font-semibold text-right">ПДВ</th>
                  <th className="px-4 py-3 font-semibold text-right">З ПДВ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rows.map((row: any, idx: number) => (
                  <RegistryRow key={idx} row={row} showFopColumn={!fopFilter} />
                ))}
              </tbody>
              <tfoot className="bg-gray-50 border-t-2 border-gray-200 font-bold text-sm">
                <tr>
                  <td className="px-4 py-3 text-gray-700" colSpan={!fopFilter ? 4 : 3}>Всього</td>
                  <td className="px-4 py-3 text-right text-gray-600">{Number(data.grandNoVat).toFixed(2)}</td>
                  <td className="px-4 py-3 text-right text-orange-600">{Number(data.grandVat).toFixed(2)}</td>
                  <td className="px-4 py-3 text-right text-blue-700">{Number(data.grandWithVat).toFixed(2)} ₴</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function RegistryRow({ row, showFopColumn }: {
  row: any;
  showFopColumn: boolean;
}) {
  return (
    <tr className="hover:bg-blue-50/30 transition-colors">
      <td className="px-4 py-3 text-gray-600 text-xs">{new Date(row.invoiceDate).toLocaleDateString('uk-UA')}</td>
      <td className="px-4 py-3 font-medium text-gray-800">№{row.number}{row.numberSuffix ?? ''}</td>
      <td className="px-4 py-3 text-gray-700">{row.client}</td>
      <td className="px-4 py-3"><FormBadge form={row.form} /></td>
      {showFopColumn && (
        <td className="px-4 py-3 text-gray-500 text-xs">{row.fopName ?? '—'}</td>
      )}
      <td className="px-4 py-3 text-right text-gray-500 text-xs">{Number(row.totalNoVat).toFixed(2)}</td>
      <td className="px-4 py-3 text-right text-orange-500 text-xs">{Number(row.vat).toFixed(2)}</td>
      <td className="px-4 py-3 text-right font-bold text-blue-600">{Number(row.totalWithVat).toFixed(2)} ₴</td>
    </tr>
  );
}

// ─── SupplierCreateModal ──────────────────────────────────────────────────────
function SupplierCreateModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const queryClient = useQueryClient();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(localDateStr(new Date()));
  const [warehouseId, setWarehouseId] = useState('');
  const [invForm, setInvForm] = useState<'FORM_1' | 'FORM_2'>('FORM_1');
  const [note, setNote] = useState('');
  const [fopChoice, setFopChoice] = useState<string | null>(null); // null → ФОП за замовчуванням
  const [items, setItems] = useState([{ productId: '', quantity: '', pricePerKg: '', comment: '' }]);

  const { data: suppliers = [] } = useQuery({ queryKey: ['suppliers'], queryFn: () => api.get('/warehouses/suppliers').then(r => r.data) });
  const { data: warehouses = [] } = useQuery({ queryKey: ['warehouses'], queryFn: () => api.get('/warehouses').then(r => r.data) });
  const { data: products = [] } = useQuery({ queryKey: ['products-active'], queryFn: () => api.get('/products/active').then(r => r.data) });
  const { data: fops = [] } = useQuery<any[]>({ queryKey: ['fops'], queryFn: () => api.get('/fops').then(r => r.data) });
  const fopId = fopChoice ?? ((fops as any[]).find((f: any) => f.isDefault)?.id ?? '');

  const inWarehouses = (warehouses as any[]).filter((w: any) => w.isActive && (w.type === 'FRIDGE' || w.type === 'SUPPLIES'));
  const addItem = () => setItems(prev => [...prev, { productId: '', quantity: '', pricePerKg: '', comment: '' }]);
  const removeItem = (idx: number) => setItems(prev => prev.filter((_, i) => i !== idx));
  const updateItem = (idx: number, key: string, val: string) => setItems(prev => prev.map((r, i) => i === idx ? { ...r, [key]: val } : r));

  const validItems = items.filter(i => i.productId && Number(i.quantity) > 0 && Number(i.pricePerKg) > 0);
  const totalWithVat = validItems.reduce((s, i) => s + r2(Number(i.quantity) * Number(i.pricePerKg)), 0);
  const totalNoVat = Number((totalWithVat / 1.2).toFixed(2));
  const totalVat = Number((totalWithVat - totalNoVat).toFixed(2));

  const handleSave = async () => {
    if (!supplierId) return setError('Оберіть постачальника');
    if (!warehouseId) return setError('Оберіть склад');
    if (!invoiceDate) return setError('Вкажіть дату');
    if (validItems.length === 0) return setError('Додайте хоча б один товар');
    setLoading(true); setError('');
    try {
      await api.post('/supplier-invoices', {
        supplierId, invoiceNumber: invoiceNumber || undefined, invoiceDate,
        warehouseId, form: invForm, note: note || undefined, fopId: fopId || null,
        items: validItems.map(i => ({ productId: i.productId, quantity: Number(i.quantity), pricePerKg: Number(i.pricePerKg), comment: i.comment || undefined })),
      });
      queryClient.invalidateQueries({ queryKey: ['supplier-invoices-list'] });
      onSaved(); onClose();
    } catch (e: any) { setError(e.response?.data?.message || 'Помилка збереження'); }
    finally { setLoading(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[60] p-3">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[95vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b shrink-0 flex items-center justify-between bg-gradient-to-r from-emerald-600 to-teal-600">
          <div>
            <h2 className="font-bold text-white text-lg">➕ Нова накладна постачальника</h2>
            <p className="text-emerald-100 text-xs mt-0.5">Прихід товару на склад</p>
          </div>
          <button onClick={onClose} className="text-white/70 hover:text-white text-2xl leading-none">×</button>
        </div>
        <div className="overflow-y-auto flex-1 p-5 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">Постачальник *</label>
              <select value={supplierId} onChange={e => setSupplierId(e.target.value)}
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500">
                <option value="">Оберіть...</option>
                {(suppliers as any[]).filter((s: any) => s.isActive).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">Склад *</label>
              <select value={warehouseId} onChange={e => setWarehouseId(e.target.value)}
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500">
                <option value="">Оберіть...</option>
                {inWarehouses.map((w: any) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">№ накладної</label>
              <input value={invoiceNumber} onChange={e => setInvoiceNumber(e.target.value)}
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">Дата *</label>
              <input type="date" value={invoiceDate} onChange={e => setInvoiceDate(e.target.value)}
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">Форма</label>
              <div className="flex rounded-xl border border-gray-200 overflow-hidden">
                {(isForm1OnlyRole(useAuthStore.getState().user?.role) ? (['FORM_1'] as const) : (['FORM_1', 'FORM_2'] as const)).map(f => (
                  <button key={f} onClick={() => setInvForm(f)}
                    className={`flex-1 py-2.5 text-xs font-medium transition-colors ${invForm === f ? 'bg-emerald-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}>
                    {f === 'FORM_1' ? '🏦 Ф1' : '💵 Ф2'}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">ФОП (покупець)</label>
              <select value={fopId} onChange={e => setFopChoice(e.target.value)}
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500">
                <option value="">— Без ФОПа —</option>
                {(fops as any[]).map((f: any) => <option key={f.id} value={f.id}>{f.name}{f.isDefault ? ' (за замовч.)' : ''}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">Примітка</label>
              <input value={note} onChange={e => setNote(e.target.value)}
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500" />
            </div>
          </div>
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-semibold text-gray-400 uppercase tracking-wide">Товари</label>
              <button onClick={addItem} className="text-xs text-emerald-600 hover:text-emerald-700 font-semibold">+ Додати</button>
            </div>
            <div className="space-y-2">
              {items.map((item, idx) => {
                const lineTotal = Number(item.quantity) > 0 && Number(item.pricePerKg) > 0 ? r2(Number(item.quantity) * Number(item.pricePerKg)) : 0;
                return (
                  <div key={idx} className="rounded-xl border border-gray-200 p-2.5 space-y-2 bg-gray-50">
                    <div className="flex items-center gap-2">
                      <select value={item.productId} onChange={e => updateItem(idx, 'productId', e.target.value)}
                        className="flex-1 min-w-0 border border-gray-300 rounded-lg px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white">
                        <option value="">Продукт...</option>
                        {(products as any[]).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                      <input type="number" step="0.001" min="0" value={item.quantity} onChange={e => updateItem(idx, 'quantity', e.target.value)}
                        onWheel={e => e.currentTarget.blur()} placeholder="кг"
                        className="w-20 border border-gray-300 rounded-lg px-2 py-1.5 text-sm text-right focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white" />
                      <input type="number" step="0.01" min="0" value={item.pricePerKg} onChange={e => updateItem(idx, 'pricePerKg', e.target.value)}
                        onWheel={e => e.currentTarget.blur()} placeholder="₴/кг"
                        className="w-24 border border-gray-300 rounded-lg px-2 py-1.5 text-sm text-right focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white" />
                      <span className="w-20 text-right text-xs font-bold text-emerald-600 shrink-0">{lineTotal > 0 ? `${lineTotal.toFixed(2)}₴` : ''}</span>
                      {items.length > 1 && <button onClick={() => removeItem(idx)} className="text-red-400 hover:text-red-600 text-lg leading-none px-1">×</button>}
                    </div>
                    <input type="text" value={item.comment} onChange={e => updateItem(idx, 'comment', e.target.value)}
                      placeholder="Коментар (необов'язково)"
                      className="w-full border border-gray-200 rounded-lg px-2 py-1.5 text-xs text-gray-600 focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white" />
                  </div>
                );
              })}
            </div>
            {totalWithVat > 0 && (
              <div className="grid grid-cols-3 gap-2 bg-emerald-50 border border-emerald-200 rounded-xl p-3 mt-2">
                <div className="text-center"><div className="text-[10px] text-gray-400 mb-0.5">Без ПДВ</div><div className="text-sm font-bold text-gray-700">{totalNoVat.toFixed(2)} ₴</div></div>
                <div className="text-center"><div className="text-[10px] text-gray-400 mb-0.5">ПДВ 20%</div><div className="text-sm font-bold text-orange-500">{totalVat.toFixed(2)} ₴</div></div>
                <div className="text-center"><div className="text-[10px] text-gray-400 mb-0.5">З ПДВ</div><div className="text-sm font-bold text-emerald-600">{totalWithVat.toFixed(2)} ₴</div></div>
              </div>
            )}
          </div>
          {error && <div className="text-red-500 text-sm bg-red-50 border border-red-100 px-3 py-2.5 rounded-xl">⚠️ {error}</div>}
        </div>
        <div className="px-5 pb-5 pt-4 border-t flex gap-2 shrink-0">
          <button onClick={onClose} className="flex-1 border border-gray-200 text-gray-600 text-sm px-4 py-2.5 rounded-xl hover:bg-gray-50">Закрити</button>
          <button onClick={handleSave} disabled={loading}
            className="flex-1 bg-emerald-600 text-white text-sm px-4 py-2.5 rounded-xl hover:bg-emerald-700 disabled:opacity-50 font-bold">
            {loading ? 'Зберігаю...' : 'Створити накладну'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── SupplierInvoiceEditModal ─────────────────────────────────────────────────
function SupplierInvoiceEditModal({ invoiceId, onClose, onSaved }: {
  invoiceId: string; onClose: () => void; onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [itemsLocked, setItemsLocked] = useState(false);

  const { data: inv, isLoading } = useQuery({
    queryKey: ['supplier-invoice', invoiceId],
    queryFn: () => api.get(`/supplier-invoices/${invoiceId}`).then(r => r.data),
  });
  const { data: suppliers = [] } = useQuery({ queryKey: ['suppliers'], queryFn: () => api.get('/warehouses/suppliers').then(r => r.data) });
  const { data: warehouses = [] } = useQuery({ queryKey: ['warehouses'], queryFn: () => api.get('/warehouses').then(r => r.data) });
  const { data: products = [] } = useQuery({ queryKey: ['products-active'], queryFn: () => api.get('/products/active').then(r => r.data) });
  const { data: fops = [] } = useQuery<any[]>({ queryKey: ['fops'], queryFn: () => api.get('/fops').then(r => r.data) });

  const [supplierId, setSupplierId] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [invForm, setInvForm] = useState<'FORM_1' | 'FORM_2'>('FORM_1');
  const [note, setNote] = useState('');
  const [fopId, setFopId] = useState('');
  const [items, setItems] = useState<{ productId: string; quantity: string; pricePerKg: string; comment: string }[]>([]);
  const [initialized, setInitialized] = useState(false);

  if (inv && !initialized) {
    setSupplierId(inv.supplierId);
    setInvoiceNumber(inv.invoiceNumber || '');
    setInvoiceDate(new Date(inv.invoiceDate).toISOString().slice(0, 10));
    setWarehouseId(inv.warehouseId);
    setInvForm(inv.form);
    setNote(inv.note || '');
    setFopId(inv.fopId || '');
    setItems(inv.items.map((i: any) => ({
      productId: i.productId,
      quantity: String(Number(i.quantity)),
      pricePerKg: String(Number(i.pricePerKg)),
      comment: i.comment || '',
    })));
    setInitialized(true);
  }

  const inWarehouses = (warehouses as any[]).filter((w: any) => w.isActive && (w.type === 'FRIDGE' || w.type === 'SUPPLIES'));
  const addItem = () => setItems(prev => [...prev, { productId: '', quantity: '', pricePerKg: '', comment: '' }]);
  const removeItem = (idx: number) => setItems(prev => prev.filter((_, i) => i !== idx));
  const updateItem = (idx: number, key: string, val: string) =>
    setItems(prev => prev.map((r, i) => i === idx ? { ...r, [key]: val } : r));

  const validItems = items.filter(i => i.productId && Number(i.quantity) > 0 && Number(i.pricePerKg) > 0);
  const totalWithVat = validItems.reduce((s, i) => s + r2(Number(i.quantity) * Number(i.pricePerKg)), 0);
  const totalNoVat = Number((totalWithVat / 1.2).toFixed(2));
  const totalVat = Number((totalWithVat - totalNoVat).toFixed(2));

  const handleSave = async () => {
    if (!supplierId) return setError('Оберіть постачальника');
    if (!warehouseId) return setError('Оберіть склад');
    setLoading(true); setError('');
    try {
      await api.patch(`/supplier-invoices/${invoiceId}`, {
        supplierId, invoiceNumber: invoiceNumber || undefined, invoiceDate,
        warehouseId, form: invForm, note: note || undefined, fopId: fopId || null,
        ...(!itemsLocked && validItems.length > 0 && {
          items: validItems.map(i => ({
            productId: i.productId,
            quantity: Number(i.quantity),
            pricePerKg: Number(i.pricePerKg),
            comment: i.comment || undefined,
          })),
        }),
      });
      queryClient.invalidateQueries({ queryKey: ['supplier-invoices-list'] });
      queryClient.invalidateQueries({ queryKey: ['supplier-invoice', invoiceId] });
      onSaved(); onClose();
    } catch (e: any) {
      const msg = e.response?.data?.message || '';
      if (e.response?.status === 409 || msg.includes('вже були використані')) {
        setItemsLocked(true);
        setError('⚠️ Позиції заблоковані: товари вже використано. Можна редагувати лише заголовок накладної.');
      } else {
        setError(msg || 'Помилка збереження');
      }
    } finally { setLoading(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[60] p-3">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[95vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b shrink-0 flex items-center justify-between bg-gradient-to-r from-emerald-600 to-teal-600">
          <div>
            <h2 className="font-bold text-white text-lg">✏️ Редагування накладної постачальника</h2>
            {inv && <p className="text-emerald-100 text-xs mt-0.5">{inv.invoiceNumber ? `№${inv.invoiceNumber} · ` : ''}{inv.supplier?.name}</p>}
          </div>
          <button onClick={onClose} className="text-white/70 hover:text-white text-2xl leading-none">×</button>
        </div>

        {isLoading ? (
          <div className="flex-1 flex items-center justify-center text-gray-400">Завантаження...</div>
        ) : (
          <div className="overflow-y-auto flex-1 p-5 space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">Постачальник *</label>
                <select value={supplierId} onChange={e => setSupplierId(e.target.value)}
                  className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500">
                  <option value="">Оберіть...</option>
                  {(suppliers as any[]).filter((s: any) => s.isActive).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">Склад *</label>
                <select value={warehouseId} onChange={e => setWarehouseId(e.target.value)}
                  className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500">
                  <option value="">Оберіть...</option>
                  {inWarehouses.map((w: any) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">№ накладної</label>
                <input value={invoiceNumber} onChange={e => setInvoiceNumber(e.target.value)}
                  className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">Дата *</label>
                <input type="date" value={invoiceDate} onChange={e => setInvoiceDate(e.target.value)}
                  className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">Форма</label>
                <div className="flex rounded-xl border border-gray-200 overflow-hidden text-sm">
                  {(isForm1OnlyRole(useAuthStore.getState().user?.role) ? (['FORM_1'] as const) : (['FORM_1', 'FORM_2'] as const)).map(f => (
                    <button key={f} onClick={() => setInvForm(f)}
                      className={`flex-1 py-2.5 transition-colors text-xs font-medium ${invForm === f ? 'bg-emerald-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}>
                      {f === 'FORM_1' ? '🏦 Ф1' : '💵 Ф2'}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">ФОП (покупець)</label>
                <select value={fopId} onChange={e => setFopId(e.target.value)}
                  className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500">
                  <option value="">— Без ФОПа —</option>
                  {(fops as any[]).map((f: any) => <option key={f.id} value={f.id}>{f.name}{f.isDefault ? ' (за замовч.)' : ''}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">Примітка</label>
                <input value={note} onChange={e => setNote(e.target.value)}
                  className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500" />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs font-semibold text-gray-400 uppercase tracking-wide">
                  Товари {itemsLocked && <span className="text-amber-500 ml-1">🔒 заблоковано</span>}
                </label>
                {!itemsLocked && <button onClick={addItem} className="text-xs text-emerald-600 hover:text-emerald-700 font-semibold">+ Додати</button>}
              </div>
              <div className="space-y-2">
                {items.map((item, idx) => {
                  const lineTotal = Number(item.quantity) > 0 && Number(item.pricePerKg) > 0
                    ? r2(Number(item.quantity) * Number(item.pricePerKg)) : 0;
                  const productName = (products as any[]).find((p: any) => p.id === item.productId)?.name || item.productId;
                  return (
                    <div key={idx} className={`rounded-xl border p-2.5 space-y-2 ${itemsLocked ? 'bg-amber-50 border-amber-200' : 'bg-gray-50 border-gray-200'}`}>
                      <div className="flex items-center gap-2">
                        {itemsLocked ? (
                          <span className="flex-1 text-sm font-medium text-gray-700">{productName}</span>
                        ) : (
                          <select value={item.productId} onChange={e => updateItem(idx, 'productId', e.target.value)}
                            className="flex-1 min-w-0 border border-gray-300 rounded-lg px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white">
                            <option value="">Продукт...</option>
                            {(products as any[]).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
                          </select>
                        )}
                        <input type="number" step="0.001" min="0" value={item.quantity} readOnly={itemsLocked}
                          onChange={e => updateItem(idx, 'quantity', e.target.value)}
                          onWheel={e => e.currentTarget.blur()}
                          placeholder="кг" className={`w-20 border rounded-lg px-2 py-1.5 text-sm text-right focus:outline-none focus:ring-2 focus:ring-emerald-500 ${itemsLocked ? 'bg-amber-50 border-amber-200' : 'border-gray-300 bg-white'}`} />
                        <input type="number" step="0.01" min="0" value={item.pricePerKg} readOnly={itemsLocked}
                          onChange={e => updateItem(idx, 'pricePerKg', e.target.value)}
                          onWheel={e => e.currentTarget.blur()}
                          placeholder="₴/кг" className={`w-24 border rounded-lg px-2 py-1.5 text-sm text-right focus:outline-none focus:ring-2 focus:ring-emerald-500 ${itemsLocked ? 'bg-amber-50 border-amber-200' : 'border-gray-300 bg-white'}`} />
                        <span className="w-20 text-right text-xs font-bold text-emerald-600 shrink-0">{lineTotal > 0 ? `${lineTotal.toFixed(2)}₴` : ''}</span>
                        {!itemsLocked && items.length > 1 && (
                          <button onClick={() => removeItem(idx)} className="text-red-400 hover:text-red-600 text-lg leading-none px-1">×</button>
                        )}
                      </div>
                      <input type="text" value={item.comment} readOnly={itemsLocked}
                        onChange={e => updateItem(idx, 'comment', e.target.value)}
                        placeholder="Коментар (необов'язково)"
                        className={`w-full border rounded-lg px-2 py-1.5 text-xs text-gray-600 focus:outline-none focus:ring-2 focus:ring-emerald-400 ${itemsLocked ? 'bg-amber-50 border-amber-200' : 'border-gray-200 bg-white'}`} />
                    </div>
                  );
                })}
              </div>
              {totalWithVat > 0 && (
                <div className="grid grid-cols-3 gap-2 bg-emerald-50 border border-emerald-200 rounded-xl p-3 mt-2">
                  <div className="text-center">
                    <div className="text-[10px] text-gray-400 mb-0.5">Без ПДВ</div>
                    <div className="text-sm font-bold text-gray-700">{totalNoVat.toFixed(2)} ₴</div>
                  </div>
                  <div className="text-center">
                    <div className="text-[10px] text-gray-400 mb-0.5">ПДВ 20%</div>
                    <div className="text-sm font-bold text-orange-500">{totalVat.toFixed(2)} ₴</div>
                  </div>
                  <div className="text-center">
                    <div className="text-[10px] text-gray-400 mb-0.5">З ПДВ</div>
                    <div className="text-sm font-bold text-emerald-600">{totalWithVat.toFixed(2)} ₴</div>
                  </div>
                </div>
              )}
            </div>

            {error && <div className="text-red-500 text-sm bg-red-50 border border-red-100 px-3 py-2.5 rounded-xl">⚠️ {error}</div>}
          </div>
        )}

        <div className="px-5 pb-5 pt-4 border-t flex gap-2 shrink-0">
          <button onClick={onClose} className="flex-1 border border-gray-200 text-gray-600 text-sm px-4 py-2.5 rounded-xl hover:bg-gray-50">Закрити</button>
          <button onClick={handleSave} disabled={loading || isLoading}
            className="flex-1 bg-emerald-600 text-white text-sm px-4 py-2.5 rounded-xl hover:bg-emerald-700 disabled:opacity-50 font-bold">
            {loading ? 'Зберігаю...' : 'Зберегти'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── SuppliersTab ─────────────────────────────────────────────────────────────
function SuppliersTab() {
  const now = new Date();
  const [from, setFrom] = useState(localDateStr(new Date(now.getFullYear(), now.getMonth(), 1)));
  const [to, setTo] = useState(localDateStr(new Date(now.getFullYear(), now.getMonth() + 1, 0)));
  const [supplierId, setSupplierId] = useState('');
  const [formFilter, setFormFilter] = useState('');
  const [fopFilter, setFopFilter] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [showMgmt, setShowMgmt] = useState(false);
  const [printLoading, setPrintLoading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const { data: suppliers = [] } = useQuery({
    queryKey: ['suppliers'],
    queryFn: () => api.get('/warehouses/suppliers').then(r => r.data),
  });
  const { data: fops = [] } = useQuery<any[]>({ queryKey: ['fops'], queryFn: () => api.get('/fops').then(r => r.data) });

  const handleDeleteInvoice = async (id: string, invoiceNumber: string | null) => {
    const label = invoiceNumber ? `№${invoiceNumber}` : 'цю накладну';
    if (!window.confirm(`Видалити ${label}? Товари будуть знято зі складу. Це незворотно.`)) return;
    setDeletingId(id);
    try {
      await api.delete(`/supplier-invoices/${id}`);
      refetch();
    } catch (e: any) {
      alert(e.response?.data?.message || 'Помилка видалення');
    } finally { setDeletingId(null); }
  };

  const { data: invoices = [], isLoading, refetch } = useQuery({
    queryKey: ['supplier-invoices-list', from, to, supplierId, formFilter, fopFilter],
    queryFn: () => api.get('/supplier-invoices', { params: { ...(from && { from }), ...(to && { to }), ...(supplierId && { supplierId }), ...(formFilter && { form: formFilter }), ...(fopFilter && { fopId: fopFilter }) } }).then(r => r.data),
  });

  const handlePrint = async () => {
    if (!from || !to) return;
    setPrintLoading(true);
    try {
      const params = new URLSearchParams({ from, to });
      if (supplierId) params.append('supplierId', supplierId);
      if (formFilter) params.append('form', formFilter);
      if (fopFilter) params.append('fopId', fopFilter);
      const r = await api.get(`/documents/reports/supplier-registry?${params}`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([r.data], { type: 'application/pdf' }));
      window.open(url, '_blank');
      setTimeout(() => window.URL.revokeObjectURL(url), 60000);
    } catch { alert('Помилка генерації'); }
    finally { setPrintLoading(false); }
  };

  const grandTotal = (invoices as any[]).reduce((s: number, inv: any) => s + Number(inv.totalWithVat || 0), 0);

  return (
    <div className="space-y-4">
      <div className="bg-gradient-to-br from-emerald-50 to-teal-50 rounded-2xl border border-emerald-100 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <ShortcutBar setFrom={setFrom} setTo={setTo} accent="emerald" />
          <button onClick={() => setShowFilters(v => !v)}
            className="text-xs text-emerald-600 border border-emerald-200 px-3 py-1.5 rounded-full hover:bg-emerald-100 font-medium shrink-0">
            {showFilters ? '▲ Фільтри' : '▼ Фільтри'}
          </button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          <div className="bg-white rounded-xl border border-emerald-200 px-3 py-2">
            <div className="text-[10px] text-emerald-600 font-semibold uppercase tracking-wide mb-1">Від</div>
            <input type="date" value={from} onChange={e => setFrom(e.target.value)} className="w-full text-sm text-gray-800 focus:outline-none bg-transparent" />
          </div>
          <div className="bg-white rounded-xl border border-emerald-200 px-3 py-2">
            <div className="text-[10px] text-emerald-600 font-semibold uppercase tracking-wide mb-1">До</div>
            <input type="date" value={to} onChange={e => setTo(e.target.value)} className="w-full text-sm text-gray-800 focus:outline-none bg-transparent" />
          </div>
          <div className="col-span-2 sm:col-span-1 bg-white rounded-xl border border-emerald-200 px-3 py-2">
            <div className="text-[10px] text-emerald-600 font-semibold uppercase tracking-wide mb-1">ФОП</div>
            <select value={fopFilter} onChange={e => setFopFilter(e.target.value)} className="w-full text-sm text-gray-800 focus:outline-none bg-transparent">
              <option value="">Всі ФОПи</option>
              <option value="none">Без ФОПа</option>
              {(fops as any[]).map((f: any) => <option key={f.id} value={f.id}>{f.name}{f.isDefault ? ' (за замовч.)' : ''}</option>)}
            </select>
          </div>
        </div>
        {showFilters && (
          <div className="grid grid-cols-2 gap-2">
            <div className="bg-white rounded-xl border border-emerald-200 px-3 py-2">
              <div className="text-[10px] text-emerald-600 font-semibold uppercase tracking-wide mb-1">Постачальник</div>
              <select value={supplierId} onChange={e => setSupplierId(e.target.value)} className="w-full text-sm text-gray-800 focus:outline-none bg-transparent">
                <option value="">Всі</option>
                {(suppliers as any[]).filter((s: any) => s.isActive).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div className="bg-white rounded-xl border border-emerald-200 px-3 py-2">
              <div className="text-[10px] text-emerald-600 font-semibold uppercase tracking-wide mb-1">Форма</div>
              <select value={formFilter} onChange={e => setFormFilter(e.target.value)} className="w-full text-sm text-gray-800 focus:outline-none bg-transparent">
                <option value="">Всі форми</option>
                <option value="FORM_1">Ф1 (безнал)</option>
                {!isForm1OnlyRole(useAuthStore.getState().user?.role) && <option value="FORM_2">Ф2 (готівка)</option>}
              </select>
            </div>
          </div>
        )}
        <div className="flex items-center justify-between pt-1">
          <div className="text-sm text-emerald-700 font-medium">
            {(invoices as any[]).length} накладних
            {grandTotal > 0 && <span className="ml-2 text-base font-bold">{r2(grandTotal).toFixed(2)} ₴</span>}
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => setShowMgmt(true)}
              className="flex items-center gap-1.5 px-3 py-2 bg-white border border-gray-200 text-gray-600 text-sm rounded-xl hover:bg-gray-50 font-medium">
              🏭 Постачальники
            </button>
            <button onClick={() => setShowCreate(true)}
              className="flex items-center gap-1.5 px-3 py-2 bg-white border border-emerald-300 text-emerald-700 text-sm rounded-xl hover:bg-emerald-50 font-semibold">
              ➕ Нова накладна
            </button>
            <button onClick={handlePrint} disabled={!from || !to || printLoading}
              className="flex items-center gap-2 px-4 py-2 bg-emerald-600 text-white text-sm rounded-xl hover:bg-emerald-700 disabled:opacity-40 font-semibold shadow-sm">
              🖨️ {printLoading ? 'Завантаження...' : 'Реєстр PDF'}
            </button>
          </div>
        </div>
      </div>

      {isLoading ? (
        <div className="text-center text-gray-400 py-12">Завантаження...</div>
      ) : (invoices as any[]).length === 0 ? (
        <div className="text-center text-gray-400 py-12 border-2 border-dashed border-gray-200 rounded-xl">
          <div className="text-3xl mb-2">📭</div>
          <div className="text-sm">Накладних не знайдено</div>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr className="text-left text-xs text-gray-500">
                  <th className="px-4 py-3 font-semibold">Дата</th>
                  <th className="px-4 py-3 font-semibold">№ накл.</th>
                  <th className="px-4 py-3 font-semibold">Постачальник</th>
                  <th className="px-4 py-3 font-semibold">Форма</th>
                  {!fopFilter && <th className="px-4 py-3 font-semibold">ФОП</th>}
                  <th className="px-4 py-3 font-semibold text-right">Без ПДВ</th>
                  <th className="px-4 py-3 font-semibold text-right">З ПДВ</th>
                  <th className="px-4 py-3"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {(invoices as any[]).map((inv: any) => (
                  <tr key={inv.id} className="hover:bg-emerald-50/50 transition-colors group">
                    <td className="px-4 py-3 text-gray-600 text-xs cursor-pointer" onClick={() => setEditingId(inv.id)}>{new Date(inv.invoiceDate).toLocaleDateString('uk-UA')}</td>
                    <td className="px-4 py-3 font-medium text-gray-800 cursor-pointer" onClick={() => setEditingId(inv.id)}>{inv.invoiceNumber || '—'}</td>
                    <td className="px-4 py-3 text-gray-700 font-medium cursor-pointer" onClick={() => setEditingId(inv.id)}>{inv.supplier?.name}</td>
                    <td className="px-4 py-3 cursor-pointer" onClick={() => setEditingId(inv.id)}><FormBadge form={inv.form} /></td>
                    {!fopFilter && <td className="px-4 py-3 text-gray-500 text-xs cursor-pointer" onClick={() => setEditingId(inv.id)}>{inv.fop?.name ?? '—'}</td>}
                    <td className="px-4 py-3 text-right text-gray-500 text-xs cursor-pointer" onClick={() => setEditingId(inv.id)}>{Number(inv.totalNoVat).toFixed(2)}</td>
                    <td className="px-4 py-3 text-right font-bold text-emerald-600 cursor-pointer" onClick={() => setEditingId(inv.id)}>{Number(inv.totalWithVat).toFixed(2)} ₴</td>
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={() => handleDeleteInvoice(inv.id, inv.invoiceNumber)}
                        disabled={deletingId === inv.id}
                        className="opacity-0 group-hover:opacity-100 text-red-400 hover:text-red-600 text-xs px-2 py-1 rounded-lg hover:bg-red-50 transition-all disabled:opacity-40">
                        {deletingId === inv.id ? '...' : '🗑'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="sm:hidden divide-y divide-gray-100">
            {(invoices as any[]).map((inv: any) => (
              <div key={inv.id} className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex-1 cursor-pointer" onClick={() => setEditingId(inv.id)}>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-gray-800">{inv.supplier?.name}</span>
                      <FormBadge form={inv.form} />
                    </div>
                    <div className="text-xs text-gray-400 mt-0.5">
                      {new Date(inv.invoiceDate).toLocaleDateString('uk-UA')}
                      {inv.invoiceNumber ? ` · №${inv.invoiceNumber}` : ''}
                      {inv.fop?.name ? ` · ${inv.fop.name}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-bold text-emerald-600 text-sm">{Number(inv.totalWithVat).toFixed(2)} ₴</span>
                    <button
                      onClick={() => handleDeleteInvoice(inv.id, inv.invoiceNumber)}
                      disabled={deletingId === inv.id}
                      className="text-red-400 hover:text-red-600 text-sm px-2 py-1 rounded-lg hover:bg-red-50 disabled:opacity-40">
                      {deletingId === inv.id ? '...' : '🗑'}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {editingId && <SupplierInvoiceEditModal invoiceId={editingId} onClose={() => setEditingId(null)} onSaved={() => { setEditingId(null); refetch(); }} />}
      {showCreate && <SupplierCreateModal onClose={() => setShowCreate(false)} onSaved={() => { setShowCreate(false); refetch(); }} />}
      {showMgmt && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[60] p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b shrink-0 flex items-center justify-between">
              <h2 className="font-bold text-gray-800 text-lg">🏭 Постачальники</h2>
              <button onClick={() => setShowMgmt(false)} className="text-gray-400 hover:text-gray-600 text-2xl leading-none">×</button>
            </div>
            <div className="overflow-y-auto flex-1 p-5">
              <SupplierMgmtTab />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── SupplierMgmtTab ──────────────────────────────────────────────────────────
const SUPPLIER_TYPE_COLOR: Record<string, string> = {
  FISH: 'bg-cyan-100 text-cyan-700',
  SERVICES: 'bg-orange-100 text-orange-700',
  SUPPLIES: 'bg-purple-100 text-purple-700',
};
const SUPPLIER_TYPE_LABEL: Record<string, string> = {
  FISH: '🐟 Рибна продукція',
  SERVICES: '🔧 Послуги',
  SUPPLIES: '🧴 Матеріали',
};

function SupplierMgmtTab() {
  const queryClient = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [supplierType, setSupplierType] = useState('');
  const [editName, setEditName] = useState('');
  const [editType, setEditType] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const { data: suppliers = [] } = useQuery({ queryKey: ['suppliers'], queryFn: () => api.get('/warehouses/suppliers').then(r => r.data) });

  const handleCreate = async () => {
    if (!name.trim()) return setError('Вкажіть назву');
    setSaving(true); setError('');
    try {
      await api.post('/warehouses/suppliers', { name: name.trim(), type: supplierType || undefined });
      queryClient.invalidateQueries({ queryKey: ['suppliers'] });
      setName(''); setSupplierType(''); setShowCreate(false);
    } catch (e: any) { setError(e.response?.data?.message || 'Помилка'); }
    finally { setSaving(false); }
  };

  const handleUpdate = async (id: string) => {
    if (!editName.trim()) return;
    setSaving(true); setError('');
    try {
      await api.patch(`/warehouses/suppliers/${id}`, { name: editName.trim(), type: editType || undefined });
      queryClient.invalidateQueries({ queryKey: ['suppliers'] });
      setEditId(null);
    } catch (e: any) { setError(e.response?.data?.message || 'Помилка'); }
    finally { setSaving(false); }
  };

  const handleToggle = async (id: string, isActive: boolean) => {
    try {
      await api.patch(`/warehouses/suppliers/${id}`, { isActive: !isActive });
      queryClient.invalidateQueries({ queryKey: ['suppliers'] });
    } catch { alert('Помилка'); }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="font-bold text-gray-800 text-lg">🏭 Постачальники</h3>
        <button onClick={() => setShowCreate(v => !v)}
          className="px-4 py-2 bg-blue-600 text-white text-sm rounded-xl hover:bg-blue-700 font-semibold">
          ➕ Додати
        </button>
      </div>

      {showCreate && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 space-y-3">
          <div className="text-sm font-semibold text-blue-800">Новий постачальник</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input value={name} onChange={e => setName(e.target.value)} placeholder="Назва постачальника"
              className="border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            <select value={supplierType} onChange={e => setSupplierType(e.target.value)}
              className="border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
              <option value="">Тип (необов'язково)</option>
              <option value="FISH">🐟 Рибна продукція</option>
              <option value="SERVICES">🔧 Послуги</option>
              <option value="SUPPLIES">🧴 Допоміжні матеріали</option>
            </select>
          </div>
          {error && <div className="text-red-500 text-xs">{error}</div>}
          <div className="flex gap-2">
            <button onClick={() => { setShowCreate(false); setName(''); setSupplierType(''); setError(''); }}
              className="flex-1 border border-gray-200 text-gray-600 text-sm px-3 py-2 rounded-xl hover:bg-gray-50">Скасувати</button>
            <button onClick={handleCreate} disabled={saving}
              className="flex-1 bg-blue-600 text-white text-sm px-3 py-2 rounded-xl hover:bg-blue-700 font-bold disabled:opacity-50">
              {saving ? 'Зберігаю...' : 'Зберегти'}
            </button>
          </div>
        </div>
      )}

      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden divide-y divide-gray-100">
        {(suppliers as any[]).length === 0 ? (
          <div className="text-center text-gray-400 py-10 text-sm">Постачальників немає</div>
        ) : (suppliers as any[]).map((s: any) => (
          <div key={s.id} className="p-4">
            {editId === s.id ? (
              <div className="space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input value={editName} onChange={e => setEditName(e.target.value)}
                    className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                  <select value={editType} onChange={e => setEditType(e.target.value)}
                    className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
                    <option value="">Тип (необов'язково)</option>
                    <option value="FISH">🐟 Рибна продукція</option>
                    <option value="SERVICES">🔧 Послуги</option>
                    <option value="SUPPLIES">🧴 Допоміжні матеріали</option>
                  </select>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => setEditId(null)} className="flex-1 text-xs border border-gray-200 text-gray-500 px-3 py-1.5 rounded-lg hover:bg-gray-50">Скасувати</button>
                  <button onClick={() => handleUpdate(s.id)} disabled={saving}
                    className="flex-1 text-xs bg-blue-600 text-white px-3 py-1.5 rounded-lg hover:bg-blue-700 font-semibold disabled:opacity-50">Зберегти</button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`font-medium text-gray-800 text-sm ${!s.isActive ? 'line-through text-gray-400' : ''}`}>{s.name}</span>
                  {s.type && (
                    <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${SUPPLIER_TYPE_COLOR[s.type] || 'bg-gray-100 text-gray-500'}`}>
                      {SUPPLIER_TYPE_LABEL[s.type] || s.type}
                    </span>
                  )}
                  {!s.isActive && <span className="text-[10px] text-red-400 font-semibold">неактивний</span>}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button onClick={() => { setEditId(s.id); setEditName(s.name); setEditType(s.type || ''); }}
                    className="text-xs border border-gray-200 text-gray-500 px-2.5 py-1.5 rounded-lg hover:bg-gray-50">✏️</button>
                  <button onClick={() => handleToggle(s.id, s.isActive)}
                    className={`text-xs border px-2.5 py-1.5 rounded-lg ${s.isActive ? 'border-red-200 text-red-500 hover:bg-red-50' : 'border-green-200 text-green-600 hover:bg-green-50'}`}>
                    {s.isActive ? 'Деакт.' : 'Акт.'}
                  </button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── PaymentModal: оплата / нарахування для клієнта або постачальника ─────────
// Однакова форма для обох сторін. Сума зберігається зі знаком:
// від'ємна = оплата (клієнт заплатив нам / ми заплатили постачальнику), додатна = нарахування.
type PaymentInitial = {
  id: string; amount: number; paymentDate: string; note: string | null;
  fopId: string | null; docNumber: string | null; invoiceRef: string | null;
};

function PaymentModal({ party, partyId, partyName, defaultFopId, initial, onClose, onSaved }: {
  party: 'client' | 'supplier';
  partyId?: string;            // не вказано → показуємо вибір контрагента
  partyName?: string;
  defaultFopId?: string;       // не вказано → ФОП за замовчуванням; '' → без ФОПа
  initial?: PaymentInitial | null;
  onClose: () => void; onSaved: () => void;
}) {
  const isEdit = !!initial;
  const isClient = party === 'client';
  const [selectedId, setSelectedId] = useState(partyId ?? '');
  const [kind, setKind] = useState<'payment' | 'charge'>(initial && initial.amount > 0 ? 'charge' : 'payment');
  const [amount, setAmount] = useState(initial ? String(Math.abs(Number(initial.amount))) : '');
  const [paymentDate, setPaymentDate] = useState(initial ? localDateStr(new Date(initial.paymentDate)) : localDateStr(new Date()));
  const [docNumber, setDocNumber] = useState(initial?.docNumber ?? '');
  const [invoiceRef, setInvoiceRef] = useState(initial?.invoiceRef ?? '');
  const [fopChoice, setFopChoice] = useState<string | null>(initial ? (initial.fopId ?? '') : (defaultFopId ?? null));
  const [note, setNote] = useState(initial?.note ?? '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const needPicker = !partyId && !isEdit;

  const { data: fops = [] } = useQuery<any[]>({ queryKey: ['fops'], queryFn: () => api.get('/fops').then(r => r.data) });
  const { data: parties = [] } = useQuery<any[]>({
    queryKey: [isClient ? 'clients' : 'suppliers'],
    queryFn: () => api.get(isClient ? '/clients' : '/warehouses/suppliers').then(r => r.data),
    enabled: needPicker,
  });
  const fopId = fopChoice ?? ((fops as any[]).find((f: any) => f.isDefault)?.id ?? '');
  const name = partyName ?? (parties as any[]).find((p: any) => p.id === selectedId)?.name ?? '';

  const handleSave = async () => {
    if (needPicker && !selectedId) return setError(isClient ? 'Виберіть клієнта' : 'Виберіть постачальника');
    const amt = parseFloat(amount.replace(',', '.'));
    if (!amount || isNaN(amt) || amt <= 0) return setError('Вкажіть суму більше нуля');
    if (!paymentDate) return setError('Вкажіть дату');
    setLoading(true); setError('');
    try {
      const body = {
        amount: kind === 'payment' ? -amt : amt,
        paymentDate,
        docNumber: docNumber || null,
        invoiceRef: invoiceRef || null,
        fopId: fopId || null,
        note: note || null,
      };
      const base = isClient ? '/orders/client-payments' : '/supplier-invoices/payments';
      if (isEdit) await api.patch(`${base}/${initial!.id}`, body);
      else await api.post(base, { [isClient ? 'clientId' : 'supplierId']: partyId || selectedId, ...body });
      onSaved(); onClose();
    } catch (e: any) { setError(e.response?.data?.message || 'Помилка'); }
    finally { setLoading(false); }
  };

  const inputCls = 'w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 bg-white';
  const labelCls = 'block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1';
  const title = isEdit
    ? (isClient ? 'Редагування оплати' : 'Редагування виплати')
    : (isClient ? 'Надходження коштів' : 'Виплата постачальнику');

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[70] p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md">
        <div className="px-5 py-4 border-b flex items-center justify-between">
          <div>
            <h3 className="font-bold text-gray-800">{title}</h3>
            {name && <p className="text-xs text-gray-400 mt-0.5">{name}</p>}
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-2xl leading-none">×</button>
        </div>
        <div className="p-5 space-y-4">
          {needPicker && (
            <div>
              <label className={labelCls}>{isClient ? 'Клієнт' : 'Постачальник'}</label>
              <select value={selectedId} onChange={e => setSelectedId(e.target.value)} className={inputCls}>
                <option value="">{isClient ? '— Виберіть клієнта —' : '— Виберіть постачальника —'}</option>
                {(parties as any[]).filter((p: any) => isClient || p.isActive).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
          )}
          <div className="flex rounded-xl border border-gray-200 overflow-hidden text-xs">
            <button onClick={() => setKind('payment')}
              className={`flex-1 px-3 py-2 font-semibold ${kind === 'payment' ? 'bg-green-600 text-white' : 'text-gray-600 hover:bg-gray-50'}`}>
              {isClient ? '💵 Оплата від клієнта' : '💸 Виплата постачальнику'}
            </button>
            <button onClick={() => setKind('charge')}
              className={`flex-1 px-3 py-2 font-semibold ${kind === 'charge' ? 'bg-orange-500 text-white' : 'text-gray-600 hover:bg-gray-50'}`}>
              ⚠️ Нарахування
            </button>
          </div>
          <div className="text-[11px] text-gray-400 -mt-2">
            {kind === 'payment'
              ? (isClient ? 'Зменшить борг клієнта' : 'Зменшить наш борг постачальнику')
              : (isClient ? 'Збільшить борг клієнта' : 'Збільшить наш борг постачальнику')}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Сума, ₴</label>
              <input type="number" step="0.01" min="0" value={amount} onChange={e => setAmount(e.target.value)}
                onWheel={e => e.currentTarget.blur()} placeholder="0.00" className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Дата</label>
              <input type="date" value={paymentDate} onChange={e => setPaymentDate(e.target.value)} className={inputCls} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>№ платіжки</label>
              <input value={docNumber} onChange={e => setDocNumber(e.target.value)} placeholder="необов'язково" className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>За накладну №</label>
              <input value={invoiceRef} onChange={e => setInvoiceRef(e.target.value)} placeholder="напр. 46, 93" className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>{isClient ? 'На ФОП' : 'З ФОП'}</label>
              <select value={fopId} onChange={e => setFopChoice(e.target.value)} className={inputCls}>
                <option value="">— Не вказано —</option>
                {(fops as any[]).map((f: any) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className={labelCls}>Примітка</label>
            <input value={note} onChange={e => setNote(e.target.value)} placeholder="необов'язково" className={inputCls} />
          </div>
          {error && <div className="text-red-500 text-xs bg-red-50 border border-red-100 px-3 py-2 rounded-xl">⚠️ {error}</div>}
        </div>
        <div className="px-5 pb-5 flex gap-2">
          <button onClick={onClose} className="flex-1 border border-gray-200 text-gray-600 text-sm px-4 py-2.5 rounded-xl hover:bg-gray-50">Скасувати</button>
          <button onClick={handleSave} disabled={loading}
            className="flex-1 bg-indigo-600 text-white text-sm px-4 py-2.5 rounded-xl hover:bg-indigo-700 disabled:opacity-50 font-bold">
            {loading ? 'Зберігаю...' : 'Зберегти'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── SettlementTab (Розрахунок) ───────────────────────────────────────────────
// Строгий табличний вигляд: один рядок = один контрагент, по кліку — розгорнута хронологія.
// Колір лише у сальдо: червоний — борг, зелений — переплата.
const fmtMoney = (v: number) => v.toLocaleString('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function SettlementTab() {
  const now = new Date();
  const [from, setFrom] = useState(localDateStr(new Date(now.getFullYear(), now.getMonth(), 1)));
  const [to, setTo] = useState(localDateStr(new Date(now.getFullYear(), now.getMonth() + 1, 0)));
  const [subTab, setSubTab] = useState<'suppliers' | 'clients'>('suppliers');
  const [fopId, setFopId] = useState('');
  const [search, setSearch] = useState('');
  const [onlyDebt, setOnlyDebt] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [modal, setModal] = useState<{ partyId?: string; partyName?: string; initial?: PaymentInitial } | null>(null);
  const queryClient = useQueryClient();
  const isSup = subTab === 'suppliers';

  const { data: fops = [] } = useQuery<any[]>({ queryKey: ['fops'], queryFn: () => api.get('/fops').then(r => r.data) });

  const { data: supRows = [], isLoading: supLoading, isError: supError } = useQuery({
    queryKey: ['settlements', from, to, fopId],
    queryFn: () => api.get('/supplier-invoices/settlements', { params: { from, to, ...(fopId && { fopId }) } }).then(r => r.data),
    enabled: !!(from && to) && isSup,
  });
  const { data: cliRows = [], isLoading: cliLoading, isError: cliError } = useQuery({
    queryKey: ['client-settlements', from, to, fopId],
    queryFn: () => api.get('/orders/reports/client-settlements', { params: { from, to, ...(fopId && { fopId }) } }).then(r => r.data),
    enabled: !!(from && to) && !isSup,
    retry: 1,
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['settlements'] });
    queryClient.invalidateQueries({ queryKey: ['client-settlements'] });
    queryClient.invalidateQueries({ queryKey: ['supplier-reconciliation'] });
    queryClient.invalidateQueries({ queryKey: ['reconciliation'] });
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Видалити цей запис?')) return;
    try {
      await api.delete(isSup ? `/supplier-invoices/payments/${id}` : `/orders/client-payments/${id}`);
      refresh();
    } catch { alert('Помилка видалення'); }
  };

  // Уніфікований рядок для обох сторін
  const rows = ((isSup ? supRows : cliRows) as any[]).map((r: any) => {
    const party = isSup ? r.supplier : r.client;
    const events: any[] = r.events ?? [];
    const paid = events.filter(e => e.type === 'payment' && e.amount < 0).reduce((s, e) => s - e.amount, 0);
    const charged = events.filter(e => e.type === 'payment' && e.amount > 0).reduce((s, e) => s + e.amount, 0);
    return { id: party.id, name: party.name, invoiced: r.periodInvoiced as number, paid, charged, balance: r.balance as number, events };
  });
  const q = search.trim().toLowerCase();
  const visible = rows
    .filter(r => !q || r.name.toLowerCase().includes(q))
    .filter(r => !onlyDebt || r.balance > 0)
    .sort((a, b) => b.balance - a.balance);

  const totalDebt = rows.reduce((s, r) => s + (r.balance > 0 ? r.balance : 0), 0);
  const totalOverpaid = rows.reduce((s, r) => s + (r.balance < 0 ? -r.balance : 0), 0);
  const debtorsCount = rows.filter(r => r.balance > 0).length;
  const isLoading = isSup ? supLoading : cliLoading;
  const isError = isSup ? supError : cliError;

  const fieldCls = 'w-full border border-gray-300 rounded-lg px-2.5 py-1.5 text-sm text-gray-800 bg-white focus:outline-none focus:ring-1 focus:ring-gray-400';
  const labelCls = 'block text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1';
  const th = 'px-3 py-2 text-[11px] font-semibold text-gray-500 uppercase tracking-wider';

  return (
    <div className="space-y-3">
      {/* Фільтри */}
      <div className="bg-white border border-gray-200 rounded-xl p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex rounded-lg border border-gray-300 overflow-hidden text-sm">
            {([['suppliers', 'Постачальники'], ['clients', 'Клієнти']] as const).map(([id, label]) => (
              <button key={id} onClick={() => { setSubTab(id); setExpandedId(null); }}
                className={`px-4 py-1.5 font-semibold transition-colors ${subTab === id ? 'bg-gray-800 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}>
                {label}
              </button>
            ))}
          </div>
          <span className="text-[11px] text-gray-500">Лише Форма 1 (безнал)</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div>
            <label className={labelCls}>Від</label>
            <input type="date" value={from} onChange={e => setFrom(e.target.value)} className={fieldCls} />
          </div>
          <div>
            <label className={labelCls}>До</label>
            <input type="date" value={to} onChange={e => setTo(e.target.value)} className={fieldCls} />
          </div>
          <div>
            <label className={labelCls}>ФОП</label>
            <select value={fopId} onChange={e => setFopId(e.target.value)} className={fieldCls}>
              <option value="">Всі ФОПи</option>
              <option value="none">Без ФОПа</option>
              {(fops as any[]).map((f: any) => <option key={f.id} value={f.id}>{f.name}{f.isDefault ? ' (за замовч.)' : ''}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Пошук</label>
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder={isSup ? 'Назва постачальника' : 'Назва клієнта'} className={fieldCls} />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ShortcutBar setFrom={setFrom} setTo={setTo} accent="slate" />
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer select-none">
              <input type="checkbox" checked={onlyDebt} onChange={e => setOnlyDebt(e.target.checked)} className="rounded border-gray-300" />
              Лише з боргом
            </label>
            <button onClick={() => setModal({})}
              className="px-3 py-1.5 text-sm font-semibold rounded-lg bg-gray-800 text-white hover:bg-gray-700">
              + {isSup ? 'Виплата' : 'Оплата'}
            </button>
          </div>
        </div>
      </div>

      {/* Підсумки */}
      <div className="grid grid-cols-3 bg-white border border-gray-200 rounded-xl divide-x divide-gray-200">
        <div className="px-4 py-2.5">
          <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider">{isSup ? 'Наш борг постачальникам' : 'Борг клієнтів'}</div>
          <div className="text-lg font-bold text-red-600 tabular-nums">{fmtMoney(totalDebt)} ₴</div>
        </div>
        <div className="px-4 py-2.5">
          <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider">Переплата</div>
          <div className="text-lg font-bold text-emerald-600 tabular-nums">{fmtMoney(totalOverpaid)} ₴</div>
        </div>
        <div className="px-4 py-2.5">
          <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider">З боргом</div>
          <div className="text-lg font-bold text-gray-800 tabular-nums">{debtorsCount} з {rows.length}</div>
        </div>
      </div>

      {/* Таблиця */}
      {isLoading ? (
        <div className="text-center text-gray-400 py-10 text-sm">Завантаження...</div>
      ) : isError ? (
        <div className="text-center text-red-500 py-10 text-sm border border-red-200 rounded-xl bg-white">Помилка завантаження</div>
      ) : visible.length === 0 ? (
        <div className="text-center text-gray-400 py-10 text-sm border border-gray-200 rounded-xl bg-white">Немає даних</div>
      ) : (
        <div className="bg-white border border-gray-200 rounded-xl overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr className="text-left">
                <th className={th}>{isSup ? 'Постачальник' : 'Клієнт'}</th>
                <th className={`${th} text-right`}>{isSup ? 'Надходження' : 'Відвантажено'}</th>
                <th className={`${th} text-right`}>{isSup ? 'Виплачено' : 'Оплачено'}</th>
                <th className={`${th} text-right`}>Нараховано</th>
                <th className={`${th} text-right`}>Сальдо</th>
                <th className="w-8"></th>
              </tr>
            </thead>
            <tbody>
              {visible.map(r => {
                const open = expandedId === r.id;
                return (
                  <SettlementRow key={r.id} row={r} open={open} isSup={isSup}
                    onToggle={() => setExpandedId(open ? null : r.id)}
                    onAdd={() => setModal({ partyId: r.id, partyName: r.name })}
                    onEdit={(ev) => setModal({ partyId: r.id, partyName: r.name, initial: {
                      id: ev.id, amount: ev.amount, paymentDate: ev.paymentDate ?? ev.date, note: ev.note ?? null,
                      fopId: ev.fopId ?? null, docNumber: ev.docNumber ?? null, invoiceRef: ev.invoiceRef ?? null,
                    } })}
                    onDelete={handleDelete}
                  />
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="text-[11px] text-gray-400 px-1">
        Колонки «{isSup ? 'Надходження' : 'Відвантажено'}», «{isSup ? 'Виплачено' : 'Оплачено'}», «Нараховано» — за обраний період. Сальдо — загальне на сьогодні.
      </div>

      {modal && (
        <PaymentModal
          party={isSup ? 'supplier' : 'client'}
          partyId={modal.partyId}
          partyName={modal.partyName}
          defaultFopId={fopId && fopId !== 'none' ? fopId : undefined}
          initial={modal.initial}
          onClose={() => setModal(null)}
          onSaved={refresh}
        />
      )}
    </div>
  );
}

function SettlementRow({ row, open, isSup, onToggle, onAdd, onEdit, onDelete }: {
  row: { id: string; name: string; invoiced: number; paid: number; charged: number; balance: number; events: any[] };
  open: boolean; isSup: boolean;
  onToggle: () => void; onAdd: () => void; onEdit: (ev: any) => void; onDelete: (id: string) => void;
}) {
  const td = 'px-3 py-2 tabular-nums';
  const balanceCls = row.balance > 0 ? 'text-red-600' : row.balance < 0 ? 'text-emerald-600' : 'text-gray-400';
  const dash = (v: number) => (v ? fmtMoney(v) : '—');
  return (
    <>
      <tr onClick={onToggle} className={`border-b border-gray-100 cursor-pointer hover:bg-gray-50 ${open ? 'bg-gray-50' : ''}`}>
        <td className="px-3 py-2 font-medium text-gray-800">{row.name}</td>
        <td className={`${td} text-right text-gray-700`}>{dash(row.invoiced)}</td>
        <td className={`${td} text-right text-gray-700`}>{dash(row.paid)}</td>
        <td className={`${td} text-right text-gray-700`}>{dash(row.charged)}</td>
        <td className={`${td} text-right font-bold ${balanceCls}`}>
          {row.balance === 0 ? '0,00' : fmtMoney(Math.abs(row.balance))}
          {row.balance !== 0 && <span className="ml-1 text-[10px] font-semibold uppercase">{row.balance > 0 ? 'борг' : 'перепл.'}</span>}
        </td>
        <td className="px-2 text-gray-400 text-xs text-center">{open ? '▾' : '▸'}</td>
      </tr>
      {open && (
        <tr className="border-b border-gray-200 bg-gray-50/60">
          <td colSpan={6} className="px-3 pb-3 pt-1">
            <div className="border border-gray-200 rounded-lg bg-white overflow-hidden">
              <table className="w-full text-xs">
                <thead className="bg-gray-50 text-gray-500">
                  <tr className="text-left">
                    <th className="px-3 py-1.5 font-semibold w-24">Дата</th>
                    <th className="px-3 py-1.5 font-semibold">Документ</th>
                    <th className="px-3 py-1.5 font-semibold">ФОП</th>
                    <th className="px-3 py-1.5 font-semibold text-right">Сума</th>
                    <th className="w-16"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {row.events.length === 0 && (
                    <tr><td colSpan={5} className="px-3 py-3 text-center text-gray-400">За період руху немає</td></tr>
                  )}
                  {row.events.map((ev: any) => {
                    const isDoc = ev.type !== 'payment';
                    const docLabel = isDoc
                      ? `Накладна${(ev.invoiceNumber || ev.orderNumber) ? ` № ${ev.invoiceNumber || ev.orderNumber}` : ''}`
                      : [
                          ev.amount < 0 ? (isSup ? 'Виплата' : 'Оплата') : 'Нарахування',
                          ev.docNumber && `п/д № ${ev.docNumber}`,
                          ev.invoiceRef && `за накл. № ${ev.invoiceRef}`,
                          ev.note,
                        ].filter(Boolean).join(' · ');
                    const sign = isDoc ? '' : ev.amount < 0 ? '−' : '+';
                    return (
                      <tr key={`${ev.type}-${ev.id}`}>
                        <td className="px-3 py-1.5 text-gray-500 tabular-nums">{new Date(ev.date).toLocaleDateString('uk-UA')}</td>
                        <td className="px-3 py-1.5 text-gray-700">{docLabel}</td>
                        <td className="px-3 py-1.5 text-gray-400">{isDoc ? '' : (ev.fopName ?? '—')}</td>
                        <td className={`px-3 py-1.5 text-right tabular-nums font-semibold ${isDoc ? 'text-gray-800' : ev.amount < 0 ? 'text-emerald-700' : 'text-orange-600'}`}>
                          {sign}{fmtMoney(Math.abs(ev.amount))}
                        </td>
                        <td className="px-2 py-1.5 text-right whitespace-nowrap">
                          {!isDoc && (
                            <>
                              <button onClick={() => onEdit(ev)} title="Редагувати" className="text-gray-400 hover:text-gray-800 px-1">✎</button>
                              <button onClick={() => onDelete(ev.id)} title="Видалити" className="text-gray-400 hover:text-red-600 px-1">✕</button>
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end mt-2">
              <button onClick={onAdd}
                className="px-3 py-1 text-xs font-semibold rounded-lg border border-gray-300 text-gray-700 bg-white hover:bg-gray-100">
                + {isSup ? 'Виплата / нарахування' : 'Оплата / нарахування'}
              </button>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

// ─── BudgetTab ────────────────────────────────────────────────────────────────
// ─── ReconciliationTab (Акти звірки): клієнти / постачальники ─────────────────
function ReconciliationTab() {
  const [kind, setKind] = useState<'clients' | 'suppliers' | 'balances'>('clients');
  return (
    <div className="space-y-4">
      <div className="flex rounded-xl border border-gray-200 overflow-hidden text-sm bg-white w-fit">
        {([['clients', '🤝 З клієнтами'], ['suppliers', '🚚 З постачальниками'], ['balances', '📊 Залишки']] as const).map(([id, label]) => (
          <button key={id} onClick={() => setKind(id)}
            className={`px-4 py-2 font-semibold transition-colors ${kind === id ? 'bg-indigo-600 text-white' : 'text-gray-600 hover:bg-gray-50'}`}>
            {label}
          </button>
        ))}
      </div>
      {kind === 'clients' ? <ClientReconciliation /> : kind === 'suppliers' ? <SupplierReconciliation /> : <BalancesTab />}
    </div>
  );
}

// ─── BalancesTab (Залишки): оборотно-сальдова відомість по контрагентах ───────
// Клієнти: Дт — нам винні, Кт — переплата клієнта. Постачальники: Кт — ми винні, Дт — наша переплата.
type BalanceRow = {
  id: string; name: string; edrpou: string | null; isActive: boolean;
  openDebit: number; openCredit: number; turnDebit: number; turnCredit: number; closeDebit: number; closeCredit: number;
};
type BalanceSection = { rows: BalanceRow[]; totals: Omit<BalanceRow, 'id' | 'name' | 'edrpou' | 'isActive'> };
type BalancesData = {
  from: string; to: string; fop: { name: string } | null; fopFilter: string | null;
  clients: BalanceSection; suppliers: BalanceSection;
  summary: { receivable: number; payable: number; net: number };
};

const BAL_COLS = ['openDebit', 'openCredit', 'turnDebit', 'turnCredit', 'closeDebit', 'closeCredit'] as const;
const balMoney = (v: number) => (v ? fmtMoney(v) : '');
const fmtDateUa = (s: string) => s.split('-').reverse().join('.');

function filterSection(section: BalanceSection, q: string, onlyDebt: boolean): BalanceSection {
  const rows = section.rows.filter(r =>
    (!q || r.name.toLowerCase().includes(q) || (r.edrpou ?? '').includes(q)) &&
    (!onlyDebt || r.closeDebit || r.closeCredit));
  if (rows.length === section.rows.length) return section;
  const totals = { openDebit: 0, openCredit: 0, turnDebit: 0, turnCredit: 0, closeDebit: 0, closeCredit: 0 };
  for (const r of rows) for (const k of BAL_COLS) totals[k] = r2(totals[k] + r[k]);
  return { rows, totals };
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

function printBalances(data: BalancesData, sections: { title: string; hint: string; s: BalanceSection }[], fopLabel: string) {
  const sectionHtml = sections.map(({ title, hint, s }) => `
    <h2>${escapeHtml(title)}</h2>
    <div class="hint">${escapeHtml(hint)}</div>
    <table>
      <thead>
        <tr><th rowspan="2" class="n">№</th><th rowspan="2">Контрагент</th><th rowspan="2">ЄДРПОУ</th>
          <th colspan="2">Сальдо на ${fmtDateUa(data.from)}</th><th colspan="2">Обороти за період</th><th colspan="2">Сальдо на ${fmtDateUa(data.to)}</th></tr>
        <tr><th>Дебет</th><th>Кредит</th><th>Дебет</th><th>Кредит</th><th>Дебет</th><th>Кредит</th></tr>
      </thead>
      <tbody>
        ${s.rows.length === 0 ? '<tr><td colspan="9" class="empty">Немає даних</td></tr>' : s.rows.map((r, i) => `
          <tr><td class="n">${i + 1}</td><td>${escapeHtml(r.name)}</td><td>${escapeHtml(r.edrpou ?? '')}</td>
          ${BAL_COLS.map(k => `<td class="m">${balMoney(r[k])}</td>`).join('')}</tr>`).join('')}
      </tbody>
      <tfoot><tr><td></td><td colspan="2">Разом</td>${BAL_COLS.map(k => `<td class="m">${fmtMoney(s.totals[k])}</td>`).join('')}</tr></tfoot>
    </table>`).join('');

  const html = `<!DOCTYPE html><html lang="uk"><head><meta charset="utf-8"><title>Залишки ${fmtDateUa(data.from)}–${fmtDateUa(data.to)}</title>
    <style>
      @page { size: A4 landscape; margin: 12mm; }
      body { font-family: Arial, sans-serif; font-size: 11px; color: #111; }
      h1 { font-size: 16px; margin: 0 0 4px; } h2 { font-size: 13px; margin: 18px 0 2px; }
      .meta { color: #444; margin-bottom: 8px; } .hint { color: #666; font-size: 10px; margin-bottom: 4px; }
      table { width: 100%; border-collapse: collapse; page-break-inside: auto; }
      tr { page-break-inside: avoid; }
      th, td { border: 1px solid #999; padding: 3px 5px; }
      th { background: #eee; font-weight: bold; text-align: center; }
      td.m { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
      td.n { text-align: center; width: 24px; } td.empty { text-align: center; color: #777; padding: 10px; }
      tfoot td { font-weight: bold; background: #f4f4f4; }
      .summary { margin-top: 18px; border-collapse: collapse; width: auto; }
      .summary td { border: 1px solid #999; padding: 4px 10px; } .summary td.m { min-width: 120px; }
      .sign { margin-top: 36px; display: flex; gap: 80px; }
      .sign div { border-top: 1px solid #111; padding-top: 3px; width: 220px; font-size: 10px; color: #444; }
    </style></head><body>
    <h1>Оборотно-сальдова відомість по контрагентах</h1>
    <div class="meta">Період: ${fmtDateUa(data.from)} – ${fmtDateUa(data.to)} · Форма 1 (безнал) · ФОП: ${escapeHtml(fopLabel)} · Сформовано ${new Date().toLocaleString('uk-UA')}</div>
    ${sectionHtml}
    <table class="summary">
      <tr><td>Дебіторська заборгованість (нам винні) на ${fmtDateUa(data.to)}</td><td class="m">${fmtMoney(data.summary.receivable)}</td></tr>
      <tr><td>Кредиторська заборгованість (ми винні) на ${fmtDateUa(data.to)}</td><td class="m">${fmtMoney(data.summary.payable)}</td></tr>
      <tr><td><b>Сальдо (дебіторська − кредиторська)</b></td><td class="m"><b>${fmtMoney(data.summary.net)}</b></td></tr>
    </table>
    <div class="sign"><div>Бухгалтер (підпис, ПІБ)</div><div>Керівник (підпис, ПІБ)</div></div>
    <script>window.onload = () => { window.print(); };</script>
    </body></html>`;

  const w = window.open('', '_blank');
  if (!w) { alert('Браузер заблокував нове вікно — дозвольте спливаючі вікна для друку'); return; }
  w.document.open();
  w.document.write(html);
  w.document.close();
}

function BalancesTable({ section, partyLabel, from, to }: { section: BalanceSection; partyLabel: string; from: string; to: string }) {
  const th = 'px-3 py-2 text-[11px] font-semibold text-gray-500 uppercase tracking-wider';
  const td = 'px-3 py-2 text-right tabular-nums whitespace-nowrap';
  return (
    <div className="bg-white border border-gray-200 rounded-xl overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-gray-50 border-b border-gray-200">
          <tr>
            <th rowSpan={2} className={`${th} text-left align-bottom`}>{partyLabel}</th>
            <th colSpan={2} className={`${th} text-center border-l border-gray-200`}>Сальдо на {fmtDateUa(from)}</th>
            <th colSpan={2} className={`${th} text-center border-l border-gray-200`}>Обороти за період</th>
            <th colSpan={2} className={`${th} text-center border-l border-gray-200`}>Сальдо на {fmtDateUa(to)}</th>
          </tr>
          <tr className="border-t border-gray-200">
            {BAL_COLS.map((k, i) => (
              <th key={k} className={`${th} text-right ${i % 2 === 0 ? 'border-l border-gray-200' : ''}`}>{i % 2 === 0 ? 'Дебет' : 'Кредит'}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {section.rows.length === 0 && (
            <tr><td colSpan={7} className="px-3 py-6 text-center text-gray-400 text-sm">Немає даних</td></tr>
          )}
          {section.rows.map(r => (
            <tr key={r.id} className="hover:bg-gray-50">
              <td className="px-3 py-2 text-gray-800">
                <span className="font-medium">{r.name}</span>
                {!r.isActive && <span className="ml-1.5 text-[10px] text-gray-400">(неактивний)</span>}
                {r.edrpou && <span className="block text-[11px] text-gray-400">ЄДРПОУ {r.edrpou}</span>}
              </td>
              <td className={`${td} text-gray-600 border-l border-gray-100`}>{balMoney(r.openDebit)}</td>
              <td className={`${td} text-gray-600`}>{balMoney(r.openCredit)}</td>
              <td className={`${td} text-gray-700 border-l border-gray-100`}>{balMoney(r.turnDebit)}</td>
              <td className={`${td} text-gray-700`}>{balMoney(r.turnCredit)}</td>
              <td className={`${td} font-semibold text-gray-900 border-l border-gray-100`}>{balMoney(r.closeDebit)}</td>
              <td className={`${td} font-semibold text-gray-900`}>{balMoney(r.closeCredit)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t-2 border-gray-300 bg-gray-50 font-bold text-gray-900">
          <tr>
            <td className="px-3 py-2.5">Разом ({section.rows.length})</td>
            {BAL_COLS.map((k, i) => (
              <td key={k} className={`${td} ${i % 2 === 0 ? 'border-l border-gray-200' : ''}`}>{fmtMoney(section.totals[k])}</td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function BalancesTab() {
  const now = new Date();
  // За замовчуванням — минулий повний місяць (залишки на кінець місяця)
  const [from, setFrom] = useState(localDateStr(new Date(now.getFullYear(), now.getMonth() - 1, 1)));
  const [to, setTo] = useState(localDateStr(new Date(now.getFullYear(), now.getMonth(), 0)));
  const [fopId, setFopId] = useState('');
  const [view, setView] = useState<'all' | 'clients' | 'suppliers'>('all');
  const [search, setSearch] = useState('');
  const [onlyDebt, setOnlyDebt] = useState(false);

  const { data: fops = [] } = useQuery<any[]>({ queryKey: ['fops'], queryFn: () => api.get('/fops').then(r => r.data) });
  const { data, isLoading, isError, error } = useQuery<BalancesData>({
    queryKey: ['balances', from, to, fopId],
    queryFn: () => api.get('/balances', { params: { from, to, ...(fopId && { fopId }) } }).then(r => r.data),
    enabled: !!(from && to),
    placeholderData: keepPreviousData,
  });

  const setMonth = (ym: string) => {
    if (!ym) return;
    const [y, m] = ym.split('-').map(Number);
    setFrom(localDateStr(new Date(y, m - 1, 1)));
    setTo(localDateStr(new Date(y, m, 0)));
  };
  const monthValue = from.slice(0, 7) === to.slice(0, 7) && from.endsWith('-01') ? from.slice(0, 7) : '';

  const q = search.trim().toLowerCase();
  const clients = data ? filterSection(data.clients, q, onlyDebt) : null;
  const suppliers = data ? filterSection(data.suppliers, q, onlyDebt) : null;
  const fopLabel = fopId === 'none' ? 'Без ФОПа' : fopId ? ((fops as any[]).find(f => f.id === fopId)?.name ?? '') : 'Всі ФОПи';

  const sections = data && clients && suppliers ? [
    ...(view !== 'suppliers' ? [{ key: 'clients', title: 'Клієнти (розрахунки з покупцями)', partyLabel: 'Клієнт',
      hint: 'Дебет — реалізація та нарахування, Кредит — оплати. Сальдо Дт — клієнт винен нам, Кт — переплата клієнта.', s: clients }] : []),
    ...(view !== 'clients' ? [{ key: 'suppliers', title: 'Постачальники (розрахунки з постачальниками)', partyLabel: 'Постачальник',
      hint: 'Дебет — наші виплати, Кредит — надходження та нарахування. Сальдо Кт — ми винні постачальнику, Дт — наша переплата.', s: suppliers }] : []),
  ] : [];

  const fieldCls = 'w-full border border-gray-300 rounded-lg px-2.5 py-1.5 text-sm text-gray-800 bg-white focus:outline-none focus:ring-1 focus:ring-gray-400';
  const labelCls = 'block text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1';

  return (
    <div className="space-y-3">
      <div className="bg-white border border-gray-200 rounded-xl p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex rounded-lg border border-gray-300 overflow-hidden text-sm">
            {([['all', 'Усі'], ['clients', 'Клієнти'], ['suppliers', 'Постачальники']] as const).map(([id, label]) => (
              <button key={id} onClick={() => setView(id)}
                className={`px-4 py-1.5 font-semibold transition-colors ${view === id ? 'bg-gray-800 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}>
                {label}
              </button>
            ))}
          </div>
          <span className="text-[11px] text-gray-500">Лише Форма 1 (безнал) · як в актах звірки</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          <div>
            <label className={labelCls}>Місяць</label>
            <input type="month" value={monthValue} onChange={e => setMonth(e.target.value)} className={fieldCls} />
          </div>
          <div>
            <label className={labelCls}>Від</label>
            <input type="date" value={from} onChange={e => setFrom(e.target.value)} className={fieldCls} />
          </div>
          <div>
            <label className={labelCls}>До (залишки на кінець дня)</label>
            <input type="date" value={to} onChange={e => setTo(e.target.value)} className={fieldCls} />
          </div>
          <div>
            <label className={labelCls}>ФОП</label>
            <select value={fopId} onChange={e => setFopId(e.target.value)} className={fieldCls}>
              <option value="">Всі ФОПи</option>
              <option value="none">Без ФОПа</option>
              {(fops as any[]).map((f: any) => <option key={f.id} value={f.id}>{f.name}{f.isDefault ? ' (за замовч.)' : ''}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Пошук</label>
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Назва або ЄДРПОУ" className={fieldCls} />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ShortcutBar setFrom={setFrom} setTo={setTo} accent="slate" />
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer select-none">
              <input type="checkbox" checked={onlyDebt} onChange={e => setOnlyDebt(e.target.checked)} className="rounded border-gray-300" />
              Лише з ненульовим кінцевим сальдо
            </label>
            <button disabled={!data} onClick={() => data && printBalances(data, sections.map(s => ({ title: s.title, hint: s.hint, s: s.s })), fopLabel)}
              className="px-3 py-1.5 text-sm font-semibold rounded-lg bg-gray-800 text-white hover:bg-gray-700 disabled:opacity-40">
              🖨️ Друк
            </button>
          </div>
        </div>
      </div>

      {data && (
        <div className="grid grid-cols-1 sm:grid-cols-3 bg-white border border-gray-200 rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-gray-200">
          <div className="px-4 py-2.5">
            <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider">Нам винні (дебіторська) на {fmtDateUa(data.to)}</div>
            <div className="text-lg font-bold text-gray-900 tabular-nums">{fmtMoney(data.summary.receivable)} ₴</div>
          </div>
          <div className="px-4 py-2.5">
            <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider">Ми винні (кредиторська) на {fmtDateUa(data.to)}</div>
            <div className="text-lg font-bold text-red-600 tabular-nums">{fmtMoney(data.summary.payable)} ₴</div>
          </div>
          <div className="px-4 py-2.5">
            <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider">Сальдо (дебіторська − кредиторська)</div>
            <div className={`text-lg font-bold tabular-nums ${data.summary.net < 0 ? 'text-red-600' : 'text-emerald-700'}`}>{fmtMoney(data.summary.net)} ₴</div>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="text-center text-gray-400 py-10 text-sm">Завантаження...</div>
      ) : isError ? (
        <div className="text-center text-red-500 py-10 text-sm border border-red-200 rounded-xl bg-white">
          {(error as any)?.response?.data?.message || 'Помилка завантаження'}
        </div>
      ) : data && sections.map(s => (
        <div key={s.key} className="space-y-1.5">
          <div className="flex flex-wrap items-baseline justify-between gap-2 px-1">
            <h3 className="text-sm font-bold text-gray-800">{s.title}</h3>
            <span className="text-[11px] text-gray-400">{s.hint}</span>
          </div>
          <BalancesTable section={s.s} partyLabel={s.partyLabel} from={data.from} to={data.to} />
        </div>
      ))}
    </div>
  );
}

// ─── SupplierReconciliation (Акт звірки з постачальником) ─────────────────────
// Рядки — з нашого боку: Дебет = виплати, Кредит = надходження (накладні Ф1).
// Сальдо від'ємне — ми винні постачальнику.
function SupplierReconciliation() {
  const now = new Date();
  const [supplierId, setSupplierId] = useState('');
  const [from, setFrom] = useState(localDateStr(new Date(now.getFullYear(), 0, 1)));
  const [to, setTo] = useState(localDateStr(now));
  const [fopId, setFopId] = useState<string | null>(null); // null = ще не вибрано → ФОП за замовчуванням
  const [showPaymentForm, setShowPaymentForm] = useState(false);
  const [editingPayment, setEditingPayment] = useState<PaymentInitial | null>(null);
  const [printLoading, setPrintLoading] = useState(false);
  const queryClient = useQueryClient();

  const { data: suppliers = [] } = useQuery<any[]>({
    queryKey: ['suppliers'],
    queryFn: () => api.get('/warehouses/suppliers').then(r => r.data),
  });
  const { data: fops = [] } = useQuery<any[]>({
    queryKey: ['fops'],
    queryFn: () => api.get('/fops').then(r => r.data),
  });
  const effectiveFopId = fopId ?? ((fops as any[]).find((f: any) => f.isDefault)?.id ?? '');

  const { data, isLoading, isError } = useQuery({
    queryKey: ['supplier-reconciliation', supplierId, effectiveFopId, from, to],
    queryFn: () => api.get('/supplier-invoices/reconciliation', {
      params: { supplierId, from, to, ...(effectiveFopId && { fopId: effectiveFopId }) },
    }).then(r => r.data),
    enabled: !!(supplierId && from && to),
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['supplier-reconciliation'] });
    queryClient.invalidateQueries({ queryKey: ['settlements'] });
  };

  const handleDeletePayment = async (id: string) => {
    if (!window.confirm('Видалити цей запис про виплату?')) return;
    try { await api.delete(`/supplier-invoices/payments/${id}`); refresh(); }
    catch { alert('Помилка видалення'); }
  };

  const handlePrint = async () => {
    setPrintLoading(true);
    try {
      const params = new URLSearchParams({ supplierId, from, to });
      if (effectiveFopId) params.append('fopId', effectiveFopId);
      const r = await api.get(`/documents/reports/supplier-reconciliation?${params}`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([r.data], { type: 'application/pdf' }));
      window.open(url, '_blank');
      setTimeout(() => window.URL.revokeObjectURL(url), 60000);
    } catch { alert('Помилка генерації'); }
    finally { setPrintLoading(false); }
  };

  const money = (v: number) => v ? v.toLocaleString('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '';
  const rows: any[] = data?.rows ?? [];
  const closing: number = data?.closingBalance ?? 0;
  const supplierName = (suppliers as any[]).find((s: any) => s.id === supplierId)?.name ?? '';

  return (
    <div className="space-y-4">
      <div className="bg-gradient-to-br from-indigo-50 to-blue-50 rounded-2xl border border-indigo-100 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-xs font-semibold text-indigo-700 bg-indigo-100 px-2.5 py-1 rounded-full">🏦 Форма 1 · дата накладної</span>
          <ShortcutBar setFrom={setFrom} setTo={setTo} accent="blue" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div className="bg-white rounded-xl border border-indigo-200 px-3 py-2">
            <div className="text-[10px] text-indigo-600 font-semibold uppercase tracking-wide mb-1">Постачальник</div>
            <select value={supplierId} onChange={e => setSupplierId(e.target.value)} className="w-full text-sm text-gray-800 focus:outline-none bg-transparent">
              <option value="">— Виберіть постачальника —</option>
              {(suppliers as any[]).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div className="bg-white rounded-xl border border-indigo-200 px-3 py-2">
            <div className="text-[10px] text-indigo-600 font-semibold uppercase tracking-wide mb-1">ФОП</div>
            <select value={effectiveFopId} onChange={e => setFopId(e.target.value)} className="w-full text-sm text-gray-800 focus:outline-none bg-transparent">
              <option value="">Всі ФОПи</option>
              <option value="none">Без ФОП (основні реквізити)</option>
              {(fops as any[]).map((f: any) => <option key={f.id} value={f.id}>{f.name}{f.isDefault ? ' (за замовч.)' : ''}</option>)}
            </select>
          </div>
          <div className="bg-white rounded-xl border border-indigo-200 px-3 py-2">
            <div className="text-[10px] text-indigo-600 font-semibold uppercase tracking-wide mb-1">Від</div>
            <input type="date" value={from} onChange={e => setFrom(e.target.value)} className="w-full text-sm text-gray-800 focus:outline-none bg-transparent" />
          </div>
          <div className="bg-white rounded-xl border border-indigo-200 px-3 py-2">
            <div className="text-[10px] text-indigo-600 font-semibold uppercase tracking-wide mb-1">До</div>
            <input type="date" value={to} onChange={e => setTo(e.target.value)} className="w-full text-sm text-gray-800 focus:outline-none bg-transparent" />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <button onClick={() => setShowPaymentForm(true)} disabled={!supplierId}
            className="px-4 py-2 border border-indigo-300 text-indigo-700 bg-white text-sm rounded-xl hover:bg-indigo-50 disabled:opacity-40 font-semibold">
            ➕ Виплата / Коригування
          </button>
          <button onClick={handlePrint} disabled={!supplierId || !from || !to || printLoading}
            className="px-4 py-2 bg-indigo-600 text-white text-sm rounded-xl hover:bg-indigo-700 disabled:opacity-40 font-semibold shadow-sm">
            🖨️ {printLoading ? 'Завантаження...' : 'Акт звірки PDF'}
          </button>
        </div>
      </div>

      {!supplierId ? (
        <div className="text-center text-gray-400 py-12 border-2 border-dashed border-gray-200 rounded-xl">
          <div className="text-3xl mb-2">📑</div>
          <div className="text-sm">Виберіть постачальника, щоб сформувати акт звірки</div>
        </div>
      ) : isLoading ? (
        <div className="text-center text-gray-400 py-12">Завантаження...</div>
      ) : isError ? (
        <div className="text-center text-red-400 py-12 border-2 border-dashed border-red-200 rounded-xl text-sm">⚠️ Помилка завантаження акту</div>
      ) : data && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-white border border-gray-200 rounded-xl p-3 text-center">
              <div className="text-[10px] text-gray-500 font-semibold uppercase tracking-wide mb-0.5">Сальдо початкове</div>
              <div className="text-base font-bold text-gray-800">{data.openingBalance.toFixed(2)} ₴</div>
            </div>
            <div className="bg-white border border-gray-200 rounded-xl p-3 text-center">
              <div className="text-[10px] text-gray-500 font-semibold uppercase tracking-wide mb-0.5">Надходження</div>
              <div className="text-base font-bold text-gray-800">{data.turnoverCredit.toFixed(2)} ₴</div>
            </div>
            <div className="bg-white border border-gray-200 rounded-xl p-3 text-center">
              <div className="text-[10px] text-gray-500 font-semibold uppercase tracking-wide mb-0.5">Виплати</div>
              <div className="text-base font-bold text-green-600">{data.turnoverDebit.toFixed(2)} ₴</div>
            </div>
            <div className={`rounded-xl p-3 text-center border ${closing < 0 ? 'bg-red-50 border-red-200' : 'bg-green-50 border-green-200'}`}>
              <div className={`text-[10px] font-semibold uppercase tracking-wide mb-0.5 ${closing < 0 ? 'text-red-500' : 'text-green-600'}`}>
                {closing < 0 ? 'Наш борг постачальнику' : closing > 0 ? 'Переплата постачальнику' : 'Сальдо кінцеве'}
              </div>
              <div className={`text-base font-black ${closing < 0 ? 'text-red-600' : 'text-green-600'}`}>{Math.abs(closing).toFixed(2)} ₴</div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-gray-200 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr className="text-left text-xs text-gray-500">
                  <th className="px-4 py-3 font-semibold">Дата</th>
                  <th className="px-4 py-3 font-semibold">Документ</th>
                  <th className="px-4 py-3 font-semibold text-right">Дебет</th>
                  <th className="px-4 py-3 font-semibold text-right">Кредит</th>
                  <th className="px-2 py-3"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                <tr className="bg-gray-50/60 font-semibold">
                  <td className="px-4 py-2.5" colSpan={2}>Сальдо початкове</td>
                  <td className="px-4 py-2.5 text-right">{data.openingBalance > 0 ? money(data.openingBalance) : ''}</td>
                  <td className="px-4 py-2.5 text-right">{data.openingBalance < 0 ? money(-data.openingBalance) : ''}</td>
                  <td></td>
                </tr>
                {rows.length === 0 && (
                  <tr><td colSpan={5} className="px-4 py-6 text-center text-gray-400 text-xs">За період немає накладних і виплат</td></tr>
                )}
                {rows.map((r: any) => (
                  <tr key={`${r.kind}-${r.id}`} className={r.kind === 'payment' ? 'bg-green-50/30' : ''}>
                    <td className="px-4 py-2.5 text-gray-600 text-xs whitespace-nowrap">{new Date(r.date).toLocaleDateString('uk-UA')}</td>
                    <td className="px-4 py-2.5 text-gray-700">{r.document}</td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap text-green-700">{money(r.debit)}</td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">{money(r.credit)}</td>
                    <td className="px-2 py-2.5 text-right">
                      {r.kind === 'payment' && (
                        <div className="flex items-center justify-end gap-2">
                          <button onClick={() => setEditingPayment({ id: r.id, ...r.payment })} title="Редагувати виплату"
                            className="text-gray-300 hover:text-indigo-600 text-xs">✏️</button>
                          <button onClick={() => handleDeletePayment(r.id)} title="Видалити виплату"
                            className="text-gray-300 hover:text-red-500 text-xs">✕</button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t-2 border-gray-200 font-bold">
                <tr>
                  <td className="px-4 py-2.5" colSpan={2}>Обороти за період</td>
                  <td className="px-4 py-2.5 text-right">{money(data.turnoverDebit)}</td>
                  <td className="px-4 py-2.5 text-right">{money(data.turnoverCredit)}</td>
                  <td></td>
                </tr>
                <tr className="bg-gray-50">
                  <td className="px-4 py-2.5" colSpan={2}>Сальдо кінцеве</td>
                  <td className="px-4 py-2.5 text-right">{closing > 0 ? money(closing) : ''}</td>
                  <td className="px-4 py-2.5 text-right">{closing < 0 ? money(-closing) : ''}</td>
                  <td></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}

      {(showPaymentForm || editingPayment) && supplierId && (
        <PaymentModal
          party="supplier"
          partyId={supplierId}
          partyName={supplierName}
          defaultFopId={effectiveFopId === 'none' ? '' : effectiveFopId}
          initial={editingPayment}
          onClose={() => { setShowPaymentForm(false); setEditingPayment(null); }}
          onSaved={refresh}
        />
      )}
    </div>
  );
}

// ─── ClientReconciliation (Акт звірки з клієнтом) ─────────────────────────────
function ClientReconciliation() {
  const now = new Date();
  const [clientId, setClientId] = useState('');
  const [fopId, setFopId] = useState<string | null>(null); // null = ще не вибрано → беремо ФОП за замовчуванням
  const [from, setFrom] = useState(localDateStr(new Date(now.getFullYear(), 0, 1)));
  const [to, setTo] = useState(localDateStr(now));
  const [showPaymentForm, setShowPaymentForm] = useState(false);
  const [editingPayment, setEditingPayment] = useState<any | null>(null);
  const [show, setShow] = useState<'all' | 'unpaid' | 'overdue'>('all');
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [printLoading, setPrintLoading] = useState(false);
  const queryClient = useQueryClient();

  const { data: clients = [] } = useQuery<any[]>({
    queryKey: ['clients'],
    queryFn: () => api.get('/clients').then(r => r.data),
  });
  const { data: fops = [] } = useQuery<any[]>({
    queryKey: ['fops'],
    queryFn: () => api.get('/fops').then(r => r.data),
  });
  const effectiveFopId = fopId ?? ((fops as any[]).find((f: any) => f.isDefault)?.id ?? '');

  const { data, isLoading, isError } = useQuery({
    queryKey: ['reconciliation', clientId, effectiveFopId, from, to],
    queryFn: () => api.get('/orders/reports/reconciliation', {
      params: { clientId, from, to, ...(effectiveFopId && { fopId: effectiveFopId }) },
    }).then(r => r.data),
    enabled: !!(clientId && from && to),
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['reconciliation'] });
    queryClient.invalidateQueries({ queryKey: ['client-settlements'] });
  };

  const handleDeletePayment = async (id: string) => {
    if (!window.confirm('Видалити цей запис про оплату?')) return;
    try { await api.delete(`/orders/client-payments/${id}`); refresh(); }
    catch { alert('Помилка видалення'); }
  };

  const handlePrint = async () => {
    setPrintLoading(true);
    try {
      const params = new URLSearchParams({ clientId, from, to });
      if (effectiveFopId) params.append('fopId', effectiveFopId);
      const r = await api.get(`/documents/reports/reconciliation?${params}`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([r.data], { type: 'application/pdf' }));
      window.open(url, '_blank');
      setTimeout(() => window.URL.revokeObjectURL(url), 60000);
    } catch { alert('Помилка генерації'); }
    finally { setPrintLoading(false); }
  };

  const handleTogglePaid = async (orderId: string, paid: boolean) => {
    setTogglingId(orderId);
    try {
      await api.patch(`/orders/${orderId}/paid`, { paid });
      queryClient.invalidateQueries({ queryKey: ['reconciliation'] });
    } catch { alert('Помилка збереження'); }
    finally { setTogglingId(null); }
  };

  const money = (v: number) => v ? v.toLocaleString('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '';
  const allRows: any[] = data?.rows ?? [];
  const closing: number = data?.closingBalance ?? 0;
  const delayDays: number | null = data?.client?.paymentDelayDays ?? null;
  const isOverdue = (r: any) => r.kind === 'order' && r.order?.daysLeft != null && r.order.daysLeft < 0;
  const unpaidOrders = allRows.filter((r: any) => r.kind === 'order' && !r.order?.paidAt);
  const overdueOrders = unpaidOrders.filter(isOverdue);
  const overdueSum = overdueOrders.reduce((s: number, r: any) => s + r.debit, 0);
  const rows = show === 'all' ? allRows : show === 'unpaid' ? unpaidOrders : overdueOrders;

  // Бейдж терміну оплати: червоний — прострочено, помаранчевий — ≤3 дні, зелений — є час
  const dueBadge = (r: any) => {
    const d = r.order?.daysLeft;
    if (d == null) return null;
    const due = r.order.dueDate ? new Date(r.order.dueDate).toLocaleDateString('uk-UA') : '';
    if (d < 0) return <span title={`Термін: ${due}`} className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-red-100 text-red-700 whitespace-nowrap">Прострочено {-d} дн.</span>;
    if (d === 0) return <span title={`Термін: ${due}`} className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-orange-100 text-orange-700 whitespace-nowrap">Сьогодні останній день</span>;
    if (d <= 3) return <span title={`Термін: ${due}`} className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-amber-100 text-amber-700 whitespace-nowrap">Залишилось {d} дн.</span>;
    return <span title={`Термін: ${due}`} className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-emerald-50 text-emerald-700 whitespace-nowrap">Залишилось {d} дн.</span>;
  };

  return (
    <div className="space-y-4">
      <div className="bg-gradient-to-br from-indigo-50 to-blue-50 rounded-2xl border border-indigo-100 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-xs font-semibold text-indigo-700 bg-indigo-100 px-2.5 py-1 rounded-full">🏦 Форма 1 · дата накладної</span>
          <ShortcutBar setFrom={setFrom} setTo={setTo} accent="blue" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div className="bg-white rounded-xl border border-indigo-200 px-3 py-2">
            <div className="text-[10px] text-indigo-600 font-semibold uppercase tracking-wide mb-1">Клієнт</div>
            <select value={clientId} onChange={e => setClientId(e.target.value)} className="w-full text-sm text-gray-800 focus:outline-none bg-transparent">
              <option value="">— Виберіть клієнта —</option>
              {(clients as any[]).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div className="bg-white rounded-xl border border-indigo-200 px-3 py-2">
            <div className="text-[10px] text-indigo-600 font-semibold uppercase tracking-wide mb-1">ФОП</div>
            <select value={effectiveFopId} onChange={e => setFopId(e.target.value)} className="w-full text-sm text-gray-800 focus:outline-none bg-transparent">
              <option value="">Всі ФОПи</option>
              <option value="none">Без ФОП (основні реквізити)</option>
              {(fops as any[]).map((f: any) => <option key={f.id} value={f.id}>{f.name}{f.isDefault ? ' (за замовч.)' : ''}</option>)}
            </select>
          </div>
          <div className="bg-white rounded-xl border border-indigo-200 px-3 py-2">
            <div className="text-[10px] text-indigo-600 font-semibold uppercase tracking-wide mb-1">Від</div>
            <input type="date" value={from} onChange={e => setFrom(e.target.value)} className="w-full text-sm text-gray-800 focus:outline-none bg-transparent" />
          </div>
          <div className="bg-white rounded-xl border border-indigo-200 px-3 py-2">
            <div className="text-[10px] text-indigo-600 font-semibold uppercase tracking-wide mb-1">До</div>
            <input type="date" value={to} onChange={e => setTo(e.target.value)} className="w-full text-sm text-gray-800 focus:outline-none bg-transparent" />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <button onClick={() => setShowPaymentForm(true)} disabled={!clientId}
            className="px-4 py-2 border border-indigo-300 text-indigo-700 bg-white text-sm rounded-xl hover:bg-indigo-50 disabled:opacity-40 font-semibold">
            ➕ Надходження коштів
          </button>
          <button onClick={handlePrint} disabled={!clientId || !from || !to || printLoading}
            className="px-4 py-2 bg-indigo-600 text-white text-sm rounded-xl hover:bg-indigo-700 disabled:opacity-40 font-semibold shadow-sm">
            🖨️ {printLoading ? 'Завантаження...' : 'Акт звірки PDF'}
          </button>
        </div>
      </div>

      {!clientId ? (
        <div className="text-center text-gray-400 py-12 border-2 border-dashed border-gray-200 rounded-xl">
          <div className="text-3xl mb-2">📑</div>
          <div className="text-sm">Виберіть клієнта, щоб сформувати акт звірки</div>
        </div>
      ) : isLoading ? (
        <div className="text-center text-gray-400 py-12">Завантаження...</div>
      ) : isError ? (
        <div className="text-center text-red-400 py-12 border-2 border-dashed border-red-200 rounded-xl text-sm">⚠️ Помилка завантаження акту</div>
      ) : data && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-white border border-gray-200 rounded-xl p-3 text-center">
              <div className="text-[10px] text-gray-500 font-semibold uppercase tracking-wide mb-0.5">Сальдо початкове</div>
              <div className="text-base font-bold text-gray-800">{data.openingBalance.toFixed(2)} ₴</div>
            </div>
            <div className="bg-white border border-gray-200 rounded-xl p-3 text-center">
              <div className="text-[10px] text-gray-500 font-semibold uppercase tracking-wide mb-0.5">Реалізація</div>
              <div className="text-base font-bold text-gray-800">{data.turnoverDebit.toFixed(2)} ₴</div>
            </div>
            <div className="bg-white border border-gray-200 rounded-xl p-3 text-center">
              <div className="text-[10px] text-gray-500 font-semibold uppercase tracking-wide mb-0.5">Оплати</div>
              <div className="text-base font-bold text-green-600">{data.turnoverCredit.toFixed(2)} ₴</div>
            </div>
            <div className={`rounded-xl p-3 text-center border ${closing > 0 ? 'bg-red-50 border-red-200' : 'bg-green-50 border-green-200'}`}>
              <div className={`text-[10px] font-semibold uppercase tracking-wide mb-0.5 ${closing > 0 ? 'text-red-500' : 'text-green-600'}`}>
                {closing > 0 ? 'Борг клієнта' : closing < 0 ? 'Переплата' : 'Сальдо кінцеве'}
              </div>
              <div className={`text-base font-black ${closing > 0 ? 'text-red-600' : 'text-green-600'}`}>{Math.abs(closing).toFixed(2)} ₴</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-gray-500">
              {delayDays != null
                ? <>Відтермінування: <b className="text-gray-700">{delayDays} дн.</b>
                    {overdueOrders.length > 0
                      ? <span className="ml-2 text-red-600 font-semibold">⚠️ Прострочено {overdueOrders.length} накл. на {overdueSum.toFixed(2)} ₴</span>
                      : <span className="ml-2 text-emerald-600">✓ Прострочених немає</span>}
                  </>
                : <>Відтермінування для клієнта не вказано — терміни не контролюються</>}
            </div>
            <div className="flex rounded-xl border border-gray-200 overflow-hidden text-xs bg-white">
              {([['all', 'Всі'], ['unpaid', `Неоплачені (${unpaidOrders.length})`], ['overdue', `Прострочені (${overdueOrders.length})`]] as const).map(([id, label]) => (
                <button key={id} onClick={() => setShow(id)}
                  className={`px-3 py-1.5 font-semibold transition-colors ${show === id ? 'bg-indigo-600 text-white' : 'text-gray-600 hover:bg-gray-50'}`}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-gray-200 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr className="text-left text-xs text-gray-500">
                  <th className="px-4 py-3 font-semibold">Дата</th>
                  <th className="px-4 py-3 font-semibold">Документ</th>
                  <th className="px-4 py-3 font-semibold text-right">Дебет</th>
                  <th className="px-4 py-3 font-semibold text-right">Кредит</th>
                  <th className="px-4 py-3 font-semibold">Оплата</th>
                  <th className="px-2 py-3"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                <tr className="bg-gray-50/60 font-semibold">
                  <td className="px-4 py-2.5" colSpan={2}>Сальдо початкове</td>
                  <td className="px-4 py-2.5 text-right">{data.openingBalance > 0 ? money(data.openingBalance) : ''}</td>
                  <td className="px-4 py-2.5 text-right">{data.openingBalance < 0 ? money(-data.openingBalance) : ''}</td>
                  <td></td><td></td>
                </tr>
                {rows.length === 0 && (
                  <tr><td colSpan={6} className="px-4 py-6 text-center text-gray-400 text-xs">
                    {show === 'all' ? 'За період немає накладних і оплат' : show === 'unpaid' ? 'Неоплачених накладних немає' : 'Прострочених накладних немає'}
                  </td></tr>
                )}
                {rows.map((r: any) => (
                  <tr key={`${r.kind}-${r.id}`} className={r.kind === 'payment' ? 'bg-green-50/30' : isOverdue(r) ? 'bg-red-50' : ''}>
                    <td className="px-4 py-2.5 text-gray-600 text-xs whitespace-nowrap">{new Date(r.date).toLocaleDateString('uk-UA')}</td>
                    <td className="px-4 py-2.5 text-gray-700">{r.document}</td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">{money(r.debit)}</td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap text-green-700">{money(r.credit)}</td>
                    <td className="px-4 py-2.5">
                      {r.kind === 'order' && (
                        <div className="flex items-center gap-2 flex-wrap">
                          <button onClick={() => handleTogglePaid(r.id, !r.order?.paidAt)} disabled={togglingId === r.id}
                            title={r.order?.paidAt ? 'Зняти відмітку оплати' : 'Відмітити як оплачену'}
                            className={`text-[11px] px-2.5 py-1 rounded-lg font-semibold border transition-colors disabled:opacity-50 whitespace-nowrap ${r.order?.paidAt
                              ? 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700'
                              : 'bg-white border-gray-300 text-gray-500 hover:border-emerald-500 hover:text-emerald-600'}`}>
                            {r.order?.paidAt ? `✓ Оплачено ${new Date(r.order.paidAt).toLocaleDateString('uk-UA')}` : '○ Не оплачено'}
                          </button>
                          {!r.order?.paidAt && dueBadge(r)}
                        </div>
                      )}
                    </td>
                    <td className="px-2 py-2.5 text-right">
                      {r.kind === 'payment' && (
                        <div className="flex items-center justify-end gap-2">
                          <button onClick={() => setEditingPayment({ id: r.id, ...r.payment })} title="Редагувати оплату"
                            className="text-gray-300 hover:text-indigo-600 text-xs">✏️</button>
                          <button onClick={() => handleDeletePayment(r.id)} title="Видалити оплату"
                            className="text-gray-300 hover:text-red-500 text-xs">✕</button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t-2 border-gray-200 font-bold">
                <tr>
                  <td className="px-4 py-2.5" colSpan={2}>Обороти за період</td>
                  <td className="px-4 py-2.5 text-right">{money(data.turnoverDebit)}</td>
                  <td className="px-4 py-2.5 text-right">{money(data.turnoverCredit)}</td>
                  <td></td><td></td>
                </tr>
                <tr className="bg-gray-50">
                  <td className="px-4 py-2.5" colSpan={2}>Сальдо кінцеве</td>
                  <td className="px-4 py-2.5 text-right">{closing > 0 ? money(closing) : ''}</td>
                  <td className="px-4 py-2.5 text-right">{closing < 0 ? money(-closing) : ''}</td>
                  <td></td><td></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}

      {(showPaymentForm || editingPayment) && clientId && (
        <PaymentModal
          party="client"
          partyId={clientId}
          partyName={(clients as any[]).find((c: any) => c.id === clientId)?.name ?? ''}
          defaultFopId={effectiveFopId === 'none' ? '' : effectiveFopId}
          initial={editingPayment}
          onClose={() => { setShowPaymentForm(false); setEditingPayment(null); }}
          onSaved={refresh}
        />
      )}
    </div>
  );
}

function BudgetTab() {
  const now = new Date();
  const [from, setFrom] = useState(localDateStr(new Date(now.getFullYear(), now.getMonth(), 1)));
  const [to, setTo] = useState(localDateStr(new Date(now.getFullYear(), now.getMonth() + 1, 0)));

  const { data, isLoading, isError } = useQuery({
    queryKey: ['budget', from, to],
    queryFn: () => api.get('/supplier-invoices/budget', { params: { from, to, form: 'FORM_1' } }).then(r => r.data),
    enabled: !!(from && to),
  });

  type Row = {
    fopId: string; name: string; companyName: string; isDefault: boolean;
    sales: number; salesNoVat: number; salesVat: number; ordersCount: number;
    purchases: number; purchasesNoVat: number; purchasesVat: number; invoicesCount: number;
    balance: number; vatDue: number; purchaseRatio: number | null;
  };
  const byFop: Row[] = data?.byFop ?? [];
  const total: Omit<Row, 'fopId' | 'name' | 'companyName' | 'isDefault'> | undefined = data?.total;
  const main = byFop.find(r => r.isDefault);
  const secondary = byFop.filter(r => !r.isDefault);

  // Підсумок по другорядних ФОПах
  const sum = (rows: Row[]) => {
    const s = rows.reduce((a, r) => ({
      sales: a.sales + r.sales, salesVat: a.salesVat + r.salesVat, ordersCount: a.ordersCount + r.ordersCount,
      purchases: a.purchases + r.purchases, purchasesVat: a.purchasesVat + r.purchasesVat, invoicesCount: a.invoicesCount + r.invoicesCount,
    }), { sales: 0, salesVat: 0, ordersCount: 0, purchases: 0, purchasesVat: 0, invoicesCount: 0 });
    const sales = r2(s.sales), purchases = r2(s.purchases), salesVat = r2(s.salesVat), purchasesVat = r2(s.purchasesVat);
    return {
      ...s, sales, purchases, salesVat, purchasesVat,
      balance: r2(sales - purchases), vatDue: r2(salesVat - purchasesVat),
      purchaseRatio: sales > 0 ? r2((purchases / sales) * 100) : null,
    };
  };
  const secondaryTotal = sum(secondary);

  const money = (v: number) => fmtMoney(v);
  const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${fmtMoney(Math.abs(v))}`;
  const fieldCls = 'w-full border border-gray-300 rounded-lg px-2.5 py-1.5 text-sm text-gray-800 bg-white focus:outline-none focus:ring-1 focus:ring-gray-400';
  const labelCls = 'block text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1';
  const th = 'px-3 py-2 text-[11px] font-semibold text-gray-500 uppercase tracking-wider whitespace-nowrap';
  const td = 'px-3 py-2 text-right tabular-nums whitespace-nowrap';

  const Ratio = ({ v }: { v: number | null }) => v == null ? <span className="text-gray-300">—</span> : (
    <div className="flex items-center justify-end gap-2">
      <div className="w-16 h-1.5 bg-gray-100 rounded-full overflow-hidden">
        <div className={`h-full ${v > 100 ? 'bg-red-500' : 'bg-gray-500'}`} style={{ width: `${Math.min(100, v)}%` }} />
      </div>
      <span className={`w-12 text-right ${v > 100 ? 'text-red-600 font-semibold' : 'text-gray-600'}`}>{v.toFixed(1)}%</span>
    </div>
  );

  const RowCells = ({ r, strong }: { r: { sales: number; salesVat: number; ordersCount: number; purchases: number; purchasesVat: number; invoicesCount: number; balance: number; vatDue: number; purchaseRatio: number | null }; strong?: boolean }) => (
    <>
      <td className={`${td} ${strong ? 'font-bold text-gray-900' : 'text-gray-800'}`}>
        {money(r.sales)}<div className="text-[10px] text-gray-400 font-normal">{r.ordersCount} накл.</div>
      </td>
      <td className={`${td} text-gray-500`}>{money(r.salesVat)}</td>
      <td className={`${td} ${strong ? 'font-bold text-gray-900' : 'text-gray-800'}`}>
        {money(r.purchases)}<div className="text-[10px] text-gray-400 font-normal">{r.invoicesCount} накл.</div>
      </td>
      <td className={`${td} text-gray-500`}>{money(r.purchasesVat)}</td>
      <td className={`${td} font-semibold ${r.balance < 0 ? 'text-red-600' : 'text-gray-900'}`}>{signed(r.balance)}</td>
      <td className={`${td} ${r.vatDue < 0 ? 'text-emerald-700' : 'text-gray-800'}`}>{signed(r.vatDue)}</td>
      <td className={`${td} text-xs`}><Ratio v={r.purchaseRatio} /></td>
    </>
  );

  return (
    <div className="space-y-3">
      {/* Період */}
      <div className="bg-white border border-gray-200 rounded-xl p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-semibold text-gray-800">Бюджет за період</div>
          <span className="text-[11px] text-gray-500">Лише Форма 1 (безнал) · суми з ПДВ, ₴</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div>
            <label className={labelCls}>Від</label>
            <input type="date" value={from} onChange={e => setFrom(e.target.value)} className={fieldCls} />
          </div>
          <div>
            <label className={labelCls}>До</label>
            <input type="date" value={to} onChange={e => setTo(e.target.value)} className={fieldCls} />
          </div>
        </div>
        <ShortcutBar setFrom={setFrom} setTo={setTo} accent="slate" />
      </div>

      {isLoading ? (
        <div className="text-center text-gray-400 py-10 text-sm">Завантаження...</div>
      ) : isError ? (
        <div className="text-center text-red-500 py-10 text-sm border border-red-200 rounded-xl bg-white">Помилка завантаження</div>
      ) : !total ? (
        <div className="text-center text-gray-400 py-10 text-sm border border-gray-200 rounded-xl bg-white">Оберіть період</div>
      ) : (
        <>
          {/* Підсумки */}
          <div className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-gray-200 rounded-xl divide-x divide-y lg:divide-y-0 divide-gray-200 overflow-hidden">
            {[
              { label: 'Продажі', value: money(total.sales), hint: `у т.ч. ПДВ ${money(total.salesVat)}`, cls: 'text-gray-900' },
              { label: 'Закупівлі', value: money(total.purchases), hint: `у т.ч. ПДВ ${money(total.purchasesVat)}`, cls: 'text-gray-900' },
              { label: 'Різниця', value: signed(total.balance), hint: total.purchaseRatio != null ? `закупівля ${total.purchaseRatio.toFixed(1)}% від продажів` : 'продажів немає', cls: total.balance < 0 ? 'text-red-600' : 'text-gray-900' },
              { label: total.vatDue >= 0 ? 'ПДВ до сплати' : 'ПДВ до відшкодування', value: money(Math.abs(total.vatDue)), hint: 'ПДВ продажів − ПДВ закупівель', cls: 'text-gray-900' },
            ].map(c => (
              <div key={c.label} className="px-4 py-3">
                <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider">{c.label}</div>
                <div className={`text-lg font-bold tabular-nums ${c.cls}`}>{c.value} ₴</div>
                <div className="text-[11px] text-gray-400 tabular-nums">{c.hint}</div>
              </div>
            ))}
          </div>

          {/* Розподіл по ФОПах */}
          <div className="bg-white border border-gray-200 rounded-xl overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr className="text-left">
                  <th className={th}>ФОП</th>
                  <th className={`${th} text-right`}>Продажі</th>
                  <th className={`${th} text-right`}>ПДВ</th>
                  <th className={`${th} text-right`}>Закупівлі</th>
                  <th className={`${th} text-right`}>ПДВ</th>
                  <th className={`${th} text-right`}>Різниця</th>
                  <th className={`${th} text-right`}>ПДВ до сплати</th>
                  <th className={`${th} text-right`}>Закупівля / продажі</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {main && (
                  <tr>
                    <td className="px-3 py-2">
                      <div className="font-semibold text-gray-900">{main.name}</div>
                      <div className="text-[10px] text-gray-500 uppercase tracking-wider">Основний ФОП</div>
                    </td>
                    <RowCells r={main} />
                  </tr>
                )}
                {secondary.length > 0 && (
                  <tr className="bg-gray-50/70">
                    <td colSpan={8} className="px-3 py-1.5 text-[10px] font-semibold text-gray-500 uppercase tracking-wider">
                      {main ? 'Другорядні ФОПи' : 'ФОПи'}
                    </td>
                  </tr>
                )}
                {secondary.map(r => (
                  <tr key={r.fopId}>
                    <td className="px-3 py-2 pl-6">
                      <div className="text-gray-800">{r.name}</div>
                      {r.companyName && r.companyName !== r.name && <div className="text-[10px] text-gray-400">{r.companyName}</div>}
                    </td>
                    <RowCells r={r} />
                  </tr>
                ))}
                {main && secondary.length > 1 && (
                  <tr className="border-t border-gray-200">
                    <td className="px-3 py-2 pl-6 text-xs font-semibold text-gray-600">Разом другорядні</td>
                    <RowCells r={secondaryTotal} />
                  </tr>
                )}
                {byFop.length === 0 && (
                  <tr><td colSpan={8} className="px-3 py-6 text-center text-gray-400">ФОПи не налаштовані</td></tr>
                )}
              </tbody>
              <tfoot className="bg-gray-50 border-t-2 border-gray-300">
                <tr>
                  <td className="px-3 py-2.5 font-bold text-gray-900">Всього</td>
                  <RowCells r={total} strong />
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="text-[11px] text-gray-400 px-1">
            Продажі — виконані заявки за датою накладної; закупівлі — накладні постачальників за датою накладної.
            Записи без ФОПа віднесено до основного ФОПа.
          </p>
        </>
      )}
    </div>
  );
}

// ─── EditArchiveOrderModal ────────────────────────────────────────────────────
function EditArchiveOrderModal({ order, onClose, onSaved }: { order: Order; onClose: () => void; onSaved: () => void }) {
  const queryClient = useQueryClient();
  const extEdit = order as Order & { numberForm?: number; numberSuffix?: string; deliveryPointId?: string; invoiceDate?: string; plannedDate?: string; fopId?: string };
  const displayNumber = String(extEdit.numberForm ?? order.number) + (extEdit.numberSuffix ?? '');

  const [clientId, setClientId] = useState(order.clientId);
  const [orderNumRaw, setOrderNumRaw] = useState(
    String(extEdit.numberForm ?? '') + (extEdit.numberSuffix ?? ''),
  );
  const [driverName, setDriverName] = useState(order.driverName || '');
  const [carNumber, setCarNumber] = useState(order.carNumber || '');
  const [deliveryPointId, setDeliveryPointId] = useState(extEdit.deliveryPointId || '');
  const [note, setNote] = useState(order.note || '');
  const [fopId, setFopId] = useState(extEdit.fopId || '');
  const [carrierId, setCarrierId] = useState<string | undefined>((order as any).carrierId ?? '');
  const [invoiceDate, setInvoiceDate] = useState(
    extEdit.invoiceDate ? new Date(extEdit.invoiceDate).toISOString().slice(0, 10) : '',
  );
  const [plannedDate, setPlannedDate] = useState(
    extEdit.plannedDate ? new Date(extEdit.plannedDate).toISOString().slice(0, 10) : '',
  );
  const [items, setItems] = useState(
    activeItems(order.items).map((i) => ({
      id: i.id,
      productId: i.productId,
      productName: i.product.name,
      productUnit: i.product.unit,
      plannedWeight: String(i.plannedWeight),
      actualWeight: i.actualWeight != null ? String(i.actualWeight) : '',
      displayUnit: (i as any).displayUnit || i.product?.unit || 'кг',
      pricePerKg: Number(i.pricePerKg ?? 0),
    })),
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const editNoVat = r2(items.reduce((s, i) => {
    const w = Number(i.actualWeight !== '' ? i.actualWeight : i.plannedWeight) || 0;
    if (i.productUnit === 'шт' && i.actualWeight === '') return s;
    return s + r2(w * (Number(i.pricePerKg) || 0));
  }, 0));
  const editWithVat = addVat(editNoVat);

  const { data: clients } = useQuery({ queryKey: ['clients'], queryFn: () => api.get('/clients').then((r) => r.data) });
  const { data: drivers = [] } = useQuery({ queryKey: ['drivers'], queryFn: () => api.get('/drivers').then((r) => r.data) });
  const { data: cars = [] } = useQuery({ queryKey: ['cars'], queryFn: () => api.get('/cars').then((r) => r.data) });
  const { data: deliveryPoints = [] } = useQuery({
    queryKey: ['delivery-points', clientId],
    queryFn: () => api.get(`/clients/${clientId}/delivery-points`).then((r) => r.data),
    enabled: !!clientId,
  });
  const { data: fopsData } = useQuery({ queryKey: ['fops'], queryFn: () => api.get('/fops').then((r) => r.data) });
  const fops: any[] = fopsData ?? [];

  const handleSave = async () => {
    if (!clientId) return setError('Оберіть клієнта');
    setLoading(true); setError('');
    try {
      await api.patch(`/orders/${order.id}`, {
        clientId,
        numberForm: parseOrderNum(orderNumRaw).num,
        // надсилаємо '' (порожній рядок) — бекенд перетворить на null, щоб очистити суфікс
        numberSuffix: parseOrderNum(orderNumRaw).suffix,
        driverName: driverName || undefined,
        carNumber: carNumber || undefined,
        deliveryPointId: deliveryPointId || undefined,
        note: note || undefined,
        plannedDate: plannedDate || undefined,
        invoiceDate: invoiceDate || undefined,
        fopId: fopId || null,
        carrierId: carrierId || null,
      });
      // Зберігаємо фактичні ваги окремо
      const weightItems = items
        .filter((i) => i.actualWeight !== '' || i.pricePerKg > 0)
        .map((i) => ({
          itemId: i.id,
          ...(i.actualWeight !== '' && { actualWeight: Number(i.actualWeight) }),
          pricePerKg: i.pricePerKg,
        }));
      if (weightItems.length > 0) {
        await api.patch(`/orders/${order.id}/items`, { items: weightItems });
      }
      queryClient.invalidateQueries({ queryKey: ['archive'] });
      onSaved();
      onClose();
    } catch (e: any) {
      const msg = e.response?.data?.message;
      try {
        const parsed = JSON.parse(msg);
        if (parsed.type === 'DUPLICATE_NUMBER') {
          setError(`⚠️ Накладна №${parsed.numberForm} вже існує. Змініть номер.`);
        } else {
          setError(msg || 'Помилка збереження');
        }
      } catch {
        setError(msg || 'Помилка збереження');
      }
    } finally { setLoading(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[60] p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b flex items-center justify-between shrink-0">
          <div>
            <h2 className="font-bold text-gray-800 text-lg">Редагування №{displayNumber}</h2>
            <p className="text-xs text-gray-400 mt-0.5">
              <FormBadge form={order.form} />
            </p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-2xl leading-none">×</button>
        </div>
        <div className="overflow-y-auto flex-1 p-5 space-y-4">

          <div>
            <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">Номер накладної</label>
            <input
              value={orderNumRaw}
              onChange={(e) => setOrderNumRaw(e.target.value)}
              placeholder="напр. 8 або 8/"
              className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            {parseOrderNum(orderNumRaw).suffix && (
              <p className="text-[10px] text-gray-400 mt-1">
                Буде: №{parseOrderNum(orderNumRaw).num}{parseOrderNum(orderNumRaw).suffix}
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">Клієнт *</label>
            <select value={clientId} onChange={(e) => { setClientId(e.target.value); setDeliveryPointId(''); }}
              className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
              <option value="">Оберіть клієнта...</option>
              {(clients as any[])?.filter((c: any) => c.isActive).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>

          {clientId && (
            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">Точка доставки</label>
              <select value={deliveryPointId} onChange={(e) => setDeliveryPointId(e.target.value)}
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
                <option value="">Не вказано</option>
                {(deliveryPoints as any[]).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">Водій</label>
              <select value={driverName} onChange={(e) => setDriverName(e.target.value)}
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
                <option value="">Оберіть...</option>
                {(drivers as any[]).filter((d: any) => d.isActive).map((d: any) => <option key={d.id} value={d.name}>🚗 {d.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">Авто</label>
              <select value={carNumber} onChange={(e) => setCarNumber(e.target.value)}
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
                <option value="">Оберіть...</option>
                {(cars as any[]).filter((c: any) => c.isActive).map((c: any) => <option key={c.id} value={c.number}>🚛 {c.number}{c.brand ? ` · ${c.brand}` : ''}</option>)}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">Дата накладної</label>
              <input type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)}
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">Планова дата</label>
              <input type="date" value={plannedDate} onChange={(e) => setPlannedDate(e.target.value)}
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">ФОП</label>
            <select value={fopId} onChange={(e) => setFopId(e.target.value)}
              className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
              <option value="">Без ФОПа</option>
              {fops.map((f: any) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          </div>
          <CarrierSelect value={carrierId} onChange={setCarrierId}
            labelClassName="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5" />

          <div>
            <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">Примітка</label>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2}
              className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none" />
          </div>

          <div>
            <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-2">Позиції</label>
            <div className="space-y-2">
              {items.map((item, idx) => (
                <div key={item.id} className="border border-gray-200 rounded-xl p-3 bg-gray-50/50">
                  <div className="text-xs font-semibold text-gray-700 mb-2">{item.productName}</div>
                  <div className="flex items-center gap-2">
                    <div className="flex-1">
                      <div className="text-[10px] text-gray-400 mb-0.5">Планова</div>
                      <input type="number" step="0.001" min="0" value={item.plannedWeight}
                        onChange={(e) => setItems((prev) => prev.map((p, i) => i === idx ? { ...p, plannedWeight: e.target.value } : p))}
                        onWheel={(e) => e.currentTarget.blur()}
                        className="w-full border border-gray-200 rounded-lg px-2 py-1.5 text-sm text-right focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white" />
                    </div>
                    <div className="text-gray-300 mt-4">→</div>
                    <div className="flex-1">
                      <div className="text-[10px] text-gray-400 mb-0.5">Фактична</div>
                      <input type="number" step="0.001" min="0" value={item.actualWeight}
                        onChange={(e) => setItems((prev) => prev.map((p, i) => i === idx ? { ...p, actualWeight: e.target.value } : p))}
                        onWheel={(e) => e.currentTarget.blur()}
                        className="w-full border border-gray-300 rounded-lg px-2 py-1.5 text-sm text-right focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white" />
                    </div>
                    <div className="text-xs text-gray-400 mt-4">{item.productUnit}</div>
                    <div className="flex-1">
                      <div className="text-[10px] text-gray-400 mb-0.5">Ціна/кг ₴</div>
                      <input type="number" step="0.01" min="0" value={item.pricePerKg || ''}
                        onChange={(e) => setItems((prev) => prev.map((p, i) => i === idx ? { ...p, pricePerKg: Number(e.target.value) } : p))}
                        onWheel={(e) => e.currentTarget.blur()}
                        placeholder="0.00"
                        className="w-full border border-amber-200 rounded-lg px-2 py-1.5 text-sm text-right focus:outline-none focus:ring-2 focus:ring-amber-400 bg-amber-50/50" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="border border-gray-200 rounded-xl divide-y divide-gray-100 text-xs">
            <div className="flex justify-between px-3 py-2 text-gray-600"><span>Разом без ПДВ</span><span className="tabular-nums">{editNoVat.toFixed(2)} ₴</span></div>
            <div className="flex justify-between px-3 py-2 text-gray-500"><span>ПДВ 20%</span><span className="tabular-nums">{r2(editWithVat - editNoVat).toFixed(2)} ₴</span></div>
            <div className="flex justify-between px-3 py-2.5 font-bold text-gray-900 text-sm bg-gray-50"><span>Всього з ПДВ</span><span className="tabular-nums">{editWithVat.toFixed(2)} ₴</span></div>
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

// ─── ArchivePage ──────────────────────────────────────────────────────────────
export default function ArchivePage() {
  const { user } = useAuthStore();
  const [activeTab, setActiveTab] = useState<'orders' | 'registry' | 'suppliers' | 'settlement' | 'reconciliation' | 'budget'>('orders');
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [editingOrder, setEditingOrder] = useState<Order | null>(null);
  const [editingFullOrder, setEditingFullOrder] = useState<Order | null>(null);
  const [form, setForm] = useState<Form | ''>('');
  const [clientId, setClientId] = useState('');
  const [number, setNumber] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [showFilters, setShowFilters] = useState(false);

  const isInspector = user?.role === 'INSPECTOR';
  const form1Only = isForm1OnlyRole(user?.role);

  const { data, isLoading } = useQuery({
    queryKey: ['archive', form, clientId, number, from, to, page, form1Only],
    queryFn: () => api.get('/orders/archive', {
      params: {
        ...(form1Only ? { form: 'FORM_1' } : form && { form }),
        ...(clientId && { clientId }), ...(number && { number }), ...(from && { from }), ...(to && { to }), page, limit: 20,
      },
    }).then((r) => r.data),
    enabled: activeTab === 'orders',
  });

  const { data: clients } = useQuery({
    queryKey: ['clients'],
    queryFn: () => api.get('/clients').then((r) => r.data),
  });

  const queryClient = useQueryClient();

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/orders/${id}`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['archive'] }); setSelectedOrder(null); },
    onError: (error: { response?: { data?: { message?: string } } }) => { alert(error.response?.data?.message || 'Помилка видалення'); },
  });

  const orders: Order[] = data?.data || [];
  const totalPages = data?.totalPages || 1;
  const total = data?.total || 0;
  const hasFilters = !!(form || clientId || number || from || to);

  const resetFilters = () => { setForm(''); setClientId(''); setNumber(''); setFrom(''); setTo(''); setPage(1); };

  const getPaginationPages = (): (number | '...')[] => {
    if (totalPages <= 7) return Array.from({ length: totalPages }, (_, i) => i + 1);
    const pages: (number | '...')[] = [1];
    if (page > 3) pages.push('...');
    for (let i = Math.max(2, page - 1); i <= Math.min(totalPages - 1, page + 1); i++) pages.push(i);
    if (page < totalPages - 2) pages.push('...');
    pages.push(totalPages);
    return pages;
  };

  const handleWeightsSaved = (updated: Order) => { setSelectedOrder(updated); setEditingOrder(null); };

  const TABS = [
    { id: 'orders',     label: '📋 Накладні',              labelMobile: '📋' },
    { id: 'registry',   label: '🖨️ Реєстр накладних',      labelMobile: '🖨️ Реєстр' },
    { id: 'suppliers',  label: '💰 Реєстр постачальників',  labelMobile: '💰 Постач.' },
    { id: 'settlement', label: '💼 Розрахунок',             labelMobile: '💼' },
    ...(isInspector ? [] : [{ id: 'reconciliation', label: '📑 Акти звірки', labelMobile: '📑 Акти' }]),
    { id: 'budget',     label: '📊 Бюджет',                 labelMobile: '📊' },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-gray-800">Бухгалтерія</h1>
          {activeTab === 'orders' && total > 0 && <p className="text-xs text-gray-400 mt-0.5">Знайдено: {total} заявок</p>}
        </div>
        {activeTab === 'orders' && (
          <button onClick={() => setShowFilters(v => !v)}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border text-sm transition-colors ${
              showFilters || hasFilters ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
            }`}>
            🔍 Фільтри
            {hasFilters && <span className="bg-white text-blue-600 text-xs px-1.5 py-0.5 rounded-full font-bold">{[form, clientId, number, from, to].filter(Boolean).length}</span>}
          </button>
        )}
      </div>

      {/* Вкладки — мобільний горизонтальний скрол */}
      <div className="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0">
        <div className="flex rounded-xl border border-gray-200 overflow-hidden text-sm w-max min-w-full sm:w-fit bg-white">
          {TABS.map((tab) => (
            <button key={tab.id} onClick={() => setActiveTab(tab.id as any)}
              className={`px-3 sm:px-4 py-2.5 font-medium transition-colors whitespace-nowrap text-xs sm:text-sm ${activeTab === tab.id ? 'bg-blue-600 text-white' : 'text-gray-600 hover:bg-gray-50'}`}>
              <span className="sm:hidden">{tab.labelMobile}</span>
              <span className="hidden sm:inline">{tab.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Вкладка: Накладні */}
      {activeTab === 'orders' && (
        <>
          {showFilters && (
            <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-3">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {!form1Only && (
                  <div>
                    <label className="block text-xs text-gray-500 mb-1">Форма</label>
                    <select value={form} onChange={(e) => { setForm(e.target.value as Form | ''); setPage(1); }}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
                      <option value="">Всі форми</option>
                      <option value="FORM_1">Форма 1 (безнал)</option>
                      <option value="FORM_2">Форма 2 (готівка)</option>
                    </select>
                  </div>
                )}
                <div>
                  <label className="block text-xs text-gray-500 mb-1">Клієнт</label>
                  <select value={clientId} onChange={(e) => { setClientId(e.target.value); setPage(1); }}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
                    <option value="">Всі клієнти</option>
                    {clients?.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-gray-500 mb-1">Номер</label>
                  <input type="number" value={number} onChange={(e) => { setNumber(e.target.value); setPage(1); }}
                    placeholder="№ накладної"
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                </div>
                <div>
                  <label className="block text-xs text-gray-500 mb-1">Від</label>
                  <input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                </div>
                <div>
                  <label className="block text-xs text-gray-500 mb-1">До</label>
                  <input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                </div>
              </div>
              {hasFilters && <button onClick={resetFilters} className="text-xs text-red-500 hover:text-red-700">× Скинути фільтри</button>}
            </div>
          )}

          {isLoading ? (
            <div className="text-center text-gray-400 py-12">Завантаження...</div>
          ) : orders.length === 0 ? (
            <div className="text-center text-gray-400 py-16 border-2 border-dashed border-gray-200 rounded-xl">
              <div className="text-4xl mb-3">📭</div>
              <div className="font-medium text-gray-500">Заявок не знайдено</div>
              {hasFilters && <button onClick={resetFilters} className="mt-2 text-xs text-blue-500 hover:text-blue-700">Скинути фільтри</button>}
            </div>
          ) : (
            <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              {/* Мобільний вид — картки */}
              <div className="sm:hidden divide-y divide-gray-100">
                {orders.map((order) => {
                  const orderTotal = calcOrderTotal(order.items);
                  const orderWeight = calcOrderWeight(order.items);
                  const extOrder = order as Order & { printedAt?: string; numberForm?: number; numberSuffix?: string; deliveryPoint?: { name: string }; invoiceDate?: string };
                  const isPrinted = !!extOrder.printedAt;
                  const displayNumber = String(extOrder.numberForm ?? order.number) + (extOrder.numberSuffix ?? '');
                  return (
                    <div key={order.id} onClick={() => setSelectedOrder(order)}
                      className="p-4 active:bg-blue-50/50 cursor-pointer">
                      <div className="flex items-start justify-between gap-2 mb-1.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-gray-800">№{displayNumber}</span>
                          {isPrinted && <span className="text-purple-400 text-xs font-bold">✓</span>}
                          <FormBadge form={order.form} />
                          <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${STATUS_COLOR[order.status]}`}>
                            {STATUS_LABEL[order.status]}
                          </span>
                        </div>
                        <span className="font-bold text-green-600 text-sm shrink-0">{(addVat(orderTotal)).toFixed(2)} ₴</span>
                      </div>
                      <div className="text-sm text-gray-700 font-medium truncate">{order.client.name}</div>
                      {extOrder.deliveryPoint && <div className="text-xs text-gray-400">📍 {extOrder.deliveryPoint.name}</div>}
                      <div className="flex items-center gap-3 mt-1.5 text-xs text-gray-400">
                        <span>{orderWeight.toFixed(1)} кг</span>
                        <span>·</span>
                        <span>{new Date(extOrder.invoiceDate ?? order.completedAt ?? order.createdAt).toLocaleDateString('uk-UA')}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
              {/* Десктопний вид — таблиця */}
              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 border-b border-gray-200">
                    <tr className="text-left text-xs text-gray-500">
                      <th className="px-4 py-3 font-semibold">№</th>
                      <th className="px-4 py-3 font-semibold">Дата накл.</th>
                      <th className="px-4 py-3 font-semibold">Клієнт</th>
                      <th className="px-4 py-3 font-semibold">Форма</th>
                      <th className="px-4 py-3 font-semibold">Статус</th>
                      <th className="px-4 py-3 font-semibold text-right">Вага</th>
                      <th className="px-4 py-3 font-semibold text-right">Сума</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {orders.map((order) => {
                      const extOrd = order as Order & { printedAt?: string; numberForm?: number; numberSuffix?: string; deliveryPoint?: { name: string }; invoiceDate?: string };
                      const invDate = extOrd.invoiceDate ?? order.completedAt ?? order.createdAt;
                      const orderTotal = calcOrderTotal(order.items);
                      const orderWeight = calcOrderWeight(order.items);
                      const isPrinted = !!extOrd.printedAt;
                      const displayNumber = String(extOrd.numberForm ?? order.number) + (extOrd.numberSuffix ?? '');
                      return (
                        <tr key={order.id} onClick={() => setSelectedOrder(order)}
                          className="hover:bg-blue-50/50 cursor-pointer transition-colors group">
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-gray-800 group-hover:text-blue-600 transition-colors">№{displayNumber}</span>
                              {isPrinted && <span className="text-purple-400 text-xs font-bold">✓</span>}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-gray-600 text-xs">{new Date(invDate).toLocaleDateString('uk-UA')}</td>
                          <td className="px-4 py-3 max-w-[160px]">
                            <span className="truncate block text-gray-700 font-medium">{order.client.name}</span>
                            {extOrd.deliveryPoint && <span className="text-[10px] text-gray-400">📍 {extOrd.deliveryPoint.name}</span>}
                          </td>
                          <td className="px-4 py-3"><FormBadge form={order.form} /></td>
                          <td className="px-4 py-3">
                            <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${STATUS_COLOR[order.status]}`}>
                              {STATUS_LABEL[order.status]}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right text-gray-600 text-xs font-medium">{orderWeight.toFixed(1)} кг</td>
                          <td className="px-4 py-3 text-right"><span className="font-bold text-green-600">{(addVat(orderTotal)).toFixed(2)} ₴</span></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {totalPages > 1 && (
                <div className="flex items-center justify-between px-4 py-3 border-t border-gray-200">
                  <div className="text-xs text-gray-500">{total} заявок · сторінка {page} з {totalPages}</div>
                  <div className="flex items-center gap-1">
                    <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}
                      className="px-3 py-1.5 text-sm border border-gray-300 rounded-lg disabled:opacity-40 hover:bg-gray-50">←</button>
                    {getPaginationPages().map((p, i) =>
                      p === '...' ? <span key={`dots-${i}`} className="px-2 text-gray-400 text-sm">…</span> : (
                        <button key={p} onClick={() => setPage(p as number)}
                          className={`w-8 h-8 text-xs rounded-lg border transition-colors ${p === page ? 'bg-blue-600 text-white border-blue-600' : 'border-gray-300 text-gray-600 hover:bg-gray-50'}`}>
                          {p}
                        </button>
                      )
                    )}
                    <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}
                      className="px-3 py-1.5 text-sm border border-gray-300 rounded-lg disabled:opacity-40 hover:bg-gray-50">→</button>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {activeTab === 'registry' && <RegistryTab />}
      {activeTab === 'suppliers' && <SuppliersTab />}
      {activeTab === 'settlement' && <SettlementTab />}
      {activeTab === 'reconciliation' && !isInspector && <ReconciliationTab />}
      {activeTab === 'budget' && <BudgetTab />}

      {selectedOrder && !editingOrder && !editingFullOrder && (
        <OrderDetailsModal order={selectedOrder} onClose={() => setSelectedOrder(null)}
          onEditWeights={(order) => setEditingOrder(order)}
          onEdit={(order) => { setEditingFullOrder(order); setSelectedOrder(null); }}
          onDelete={(id) => { if (window.confirm('Видалити заявку? Це незворотно.')) deleteMutation.mutate(id); }}
          userRole={user?.role || ''} />
      )}
      {editingOrder && (
        <WeightsEditModal order={editingOrder} onClose={() => setEditingOrder(null)} onSaved={handleWeightsSaved} />
      )}
      {editingFullOrder && (
        <EditArchiveOrderModal order={editingFullOrder} onClose={() => setEditingFullOrder(null)}
          onSaved={() => setEditingFullOrder(null)} />
      )}
    </div>
  );
}

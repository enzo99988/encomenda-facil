import { useState } from "react";
import { Check, Info, X } from "lucide-react";
import type { DeliveryRecord, DeliveryStatus, OrderRecord } from "../types/database";
import { getLocalDateIso } from "../lib/analytics";
import { updateDelivery, upsertDeliveryForOrder } from "../services";

const DELIVERY_STATUSES: DeliveryStatus[] = ["Agendada", "Em rota", "Entregue", "Cancelada"];

export function DeliveryModal({
  establishmentId,
  orders,
  editingDelivery,
  onClose,
  onSaved,
  onNotify
}: {
  establishmentId: string;
  orders: OrderRecord[];
  editingDelivery: DeliveryRecord | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onNotify: (msg: string) => void;
}) {
  const defaultOrder = orders.find(o => o.status !== "Entregue") ?? orders[0] ?? null;

  const [orderId, setOrderId] = useState(editingDelivery?.order_id ?? defaultOrder?.id ?? "");
  const [scheduledDate, setScheduledDate] = useState(
    editingDelivery?.scheduled_date ??
      defaultOrder?.delivery_date ??
      getLocalDateIso()
  );
  const [scheduledTime, setScheduledTime] = useState(
    (editingDelivery?.scheduled_time ?? defaultOrder?.delivery_time ?? "10:00").slice(0, 5)
  );
  const [address, setAddress] = useState(editingDelivery?.address ?? "");
  const [status, setStatus] = useState<DeliveryStatus>(editingDelivery?.status ?? "Agendada");
  const [busy, setBusy] = useState(false);

  const handleSave = async () => {
    if (!orderId || !scheduledDate) {
      onNotify("Selecione o pedido e informe a data da entrega.");
      return;
    }

    setBusy(true);
    try {
      const res = editingDelivery
        ? await updateDelivery(establishmentId, editingDelivery.id, {
            scheduled_date: scheduledDate,
            scheduled_time: scheduledTime || "10:00",
            address: address.trim() || null,
            status
          })
        : await upsertDeliveryForOrder(establishmentId, {
            order_id: orderId,
            scheduled_date: scheduledDate,
            scheduled_time: scheduledTime || "10:00",
            address: address.trim() || null,
            status
          });

      if (res.error) {
        onNotify(`Erro ao salvar entrega: ${res.error}`);
        return;
      }

      await onSaved();
      onNotify("Entrega atualizada no Supabase.");
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal card" onClick={e => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h2>{editingDelivery ? "Editar entrega" : "Agendar entrega"}</h2>
            <p>Defina data, horário, endereço e status da saída.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar modal">
            <X size={19} />
          </button>
        </div>

        {!editingDelivery && (
          <label>
            Pedido
            <select
              value={orderId}
              onChange={e => {
                const id = e.target.value;
                setOrderId(id);
                const chosen = orders.find(o => o.id === id);
                if (chosen) {
                  setScheduledDate(chosen.delivery_date);
                  setScheduledTime(chosen.delivery_time.slice(0, 5));
                }
              }}
            >
              {orders.length === 0 && <option value="">Nenhum pedido disponível</option>}
              {orders.map(o => (
                <option key={o.id} value={o.id}>
                  {o.code} — {o.customer_name} ({o.item_summary})
                </option>
              ))}
            </select>
          </label>
        )}

        <div className="form-row">
          <label>
            Data da entrega
            <input
              type="date"
              value={scheduledDate}
              onChange={e => setScheduledDate(e.target.value)}
            />
          </label>
          <label>
            Horário
            <input
              type="time"
              value={scheduledTime}
              onChange={e => setScheduledTime(e.target.value)}
            />
          </label>
        </div>

        <label>
          Endereço de entrega <span className="field-hint">(opcional)</span>
          <input
            value={address}
            onChange={e => setAddress(e.target.value)}
            placeholder="Ex.: Rua das Flores, 240 — Apto 12"
          />
        </label>

        <label>
          Status da entrega
          <select value={status} onChange={e => setStatus(e.target.value as DeliveryStatus)}>
            {DELIVERY_STATUSES.map(st => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
        </label>

        {status === "Cancelada" && (
          <div className="soft-note" style={{ marginTop: 0, marginBottom: "14px" }}>
            <Info size={15} /> Cancelar esta entrega não altera nem cancela o pedido na cozinha ou nos relatórios.
          </div>
        )}

        <div className="modal-actions">
          <button type="button" className="outline-btn" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="button"
            className="primary-btn"
            onClick={handleSave}
            disabled={busy || !orderId}
          >
            <Check size={15} /> Salvar entrega
          </button>
        </div>
      </div>
    </div>
  );
}

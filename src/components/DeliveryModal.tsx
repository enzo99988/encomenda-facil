import { useState, type FormEvent } from "react";
import { Check, Info, Plus, Truck, X } from "lucide-react";
import type { DeliveryRecord, DeliveryStatus, OrderRecord } from "../types/database";
import { getLocalDateIso } from "../lib/analytics";
import { updateDelivery, upsertDeliveryForOrder } from "../services";

const DELIVERY_STATUSES: DeliveryStatus[] = ["Agendada", "Em rota", "Entregue", "Cancelada"];

export function DeliveryModal({
  establishmentId,
  orders,
  existingDeliveries = [],
  editingDelivery,
  onOpenNewOrder,
  onClose,
  onSaved,
  onNotify
}: {
  establishmentId: string;
  orders: OrderRecord[];
  existingDeliveries?: DeliveryRecord[];
  editingDelivery: DeliveryRecord | null;
  onOpenNewOrder?: () => void;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onNotify: (msg: string) => void;
}) {
  const deliveryByOrderId = new Map(existingDeliveries.map(d => [d.order_id, d]));
  const defaultOrder =
    orders.find(o => o.status !== "Entregue" && !deliveryByOrderId.has(o.id)) ??
    orders.find(o => o.status !== "Entregue") ??
    orders[0] ??
    null;

  const initialExisting = !editingDelivery && defaultOrder ? deliveryByOrderId.get(defaultOrder.id) : undefined;

  const [orderId, setOrderId] = useState(editingDelivery?.order_id ?? defaultOrder?.id ?? "");
  const [scheduledDate, setScheduledDate] = useState(
    editingDelivery?.scheduled_date ??
      initialExisting?.scheduled_date ??
      defaultOrder?.delivery_date ??
      getLocalDateIso()
  );
  const [scheduledTime, setScheduledTime] = useState(
    String(
      editingDelivery?.scheduled_time ??
        initialExisting?.scheduled_time ??
        defaultOrder?.delivery_time ??
        "10:00"
    ).slice(0, 5)
  );
  const [address, setAddress] = useState(
    editingDelivery?.address ?? initialExisting?.address ?? ""
  );
  const [status, setStatus] = useState<DeliveryStatus>(
    editingDelivery?.status ?? initialExisting?.status ?? "Agendada"
  );
  const [busy, setBusy] = useState(false);

  const existingForSelected = !editingDelivery && orderId ? deliveryByOrderId.get(orderId) : undefined;

  const handleSave = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!orderId || !scheduledDate) {
      onNotify("Selecione o pedido e informe a data da entrega.");
      return;
    }

    setBusy(true);
    try {
      const updatePayload = {
        scheduled_date: scheduledDate,
        scheduled_time: scheduledTime || "10:00",
        address: address.trim() || null,
        status
      };
      const upsertPayload = {
        order_id: orderId,
        ...updatePayload
      };

      const res = editingDelivery
        ? await updateDelivery(establishmentId, editingDelivery.id, updatePayload)
        : await upsertDeliveryForOrder(establishmentId, upsertPayload);

      if (res.error) {
        onNotify(`Erro ao salvar entrega: ${res.error}`);
        return;
      }

      await onSaved();
      onNotify("Entrega atualizada com sucesso.");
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

        {!editingDelivery && orders.length === 0 ? (
          <>
            <div className="soft-note" style={{ marginTop: 0, marginBottom: "16px" }}>
              <Truck size={15} /> Não há pedidos cadastrados ainda. Crie uma encomenda primeiro para agendar a entrega.
            </div>
            <div className="modal-actions">
              <button type="button" className="outline-btn" onClick={onClose}>
                Fechar
              </button>
              {onOpenNewOrder && (
                <button
                  type="button"
                  className="primary-btn"
                  onClick={() => {
                    onClose();
                    onOpenNewOrder();
                  }}
                >
                  <Plus size={15} /> Novo pedido
                </button>
              )}
            </div>
          </>
        ) : (
          <form onSubmit={e => void handleSave(e)} noValidate>
            {!editingDelivery && (
              <label>
                Pedido
                <select
                  value={orderId}
                  onChange={e => {
                    const id = e.target.value;
                    setOrderId(id);
                    const chosen = orders.find(o => o.id === id);
                    const existing = deliveryByOrderId.get(id);
                    if (existing) {
                      setScheduledDate(existing.scheduled_date);
                      setScheduledTime((existing.scheduled_time ?? "10:00").slice(0, 5));
                      setAddress(existing.address ?? "");
                      setStatus(existing.status);
                    } else if (chosen) {
                      setScheduledDate(chosen.delivery_date);
                      setScheduledTime((chosen.delivery_time ?? "10:00").slice(0, 5));
                      setAddress("");
                      setStatus(chosen.status === "Entregue" ? "Entregue" : "Agendada");
                    }
                  }}
                >
                  {orders.map(o => (
                    <option key={o.id} value={o.id}>
                      {o.code} — {o.customer_name} ({o.item_summary})
                    </option>
                  ))}
                </select>
                {existingForSelected && (
                  <span className="field-hint">
                    Este pedido já possui entrega registrada ({existingForSelected.status}); salvar atualizará o agendamento existente sem duplicar.
                  </span>
                )}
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
                type="submit"
                className="primary-btn"
                disabled={busy || !orderId}
              >
                <Check size={15} /> {busy ? "Salvando..." : "Salvar entrega"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

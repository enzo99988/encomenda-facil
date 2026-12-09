import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Check, ChefHat, Plus, X } from "lucide-react";
import type {
  OrderRecord,
  ProductionStage,
  ProductionTaskRecord
} from "../types/database";
import {
  orderStatusToProductionStage,
  productionStageToOrderStatus,
  updateOrderStatus,
  upsertProductionTaskForOrder
} from "../services";

const STAGES: ProductionStage[] = ["A preparar", "Em produção", "Prontos", "Concluído"];

export function ProductionTaskModal({
  establishmentId,
  orders,
  tasks,
  onClose,
  onSaved,
  onNotify,
  onOpenNewOrder
}: {
  establishmentId: string;
  orders: OrderRecord[];
  tasks: ProductionTaskRecord[];
  onClose: () => void;
  onSaved: () => Promise<void>;
  onNotify: (msg: string) => void;
  onOpenNewOrder: () => void;
}) {
  const taskByOrderId = useMemo(() => new Map(tasks.map(t => [t.order_id, t])), [tasks]);

  const sortedOrders = useMemo(() => {
    return [...orders].sort((a, b) => {
      const aHas = taskByOrderId.has(a.id) ? 1 : 0;
      const bHas = taskByOrderId.has(b.id) ? 1 : 0;
      if (aHas !== bHas) return aHas - bHas;
      return `${a.delivery_date} ${a.delivery_time}`.localeCompare(
        `${b.delivery_date} ${b.delivery_time}`
      );
    });
  }, [orders, taskByOrderId]);

  const defaultOrder = sortedOrders.find(o => !taskByOrderId.has(o.id)) ?? sortedOrders[0] ?? null;

  const [orderId, setOrderId] = useState(defaultOrder?.id ?? "");
  const [stage, setStage] = useState<ProductionStage>(
    defaultOrder
      ? taskByOrderId.get(defaultOrder.id)?.stage ?? orderStatusToProductionStage(defaultOrder.status)
      : "A preparar"
  );
  const [scheduledDate, setScheduledDate] = useState(
    defaultOrder ? taskByOrderId.get(defaultOrder.id)?.scheduled_date ?? defaultOrder.delivery_date : ""
  );
  const [scheduledTime, setScheduledTime] = useState(
    defaultOrder
      ? (taskByOrderId.get(defaultOrder.id)?.scheduled_time ?? defaultOrder.delivery_time ?? "10:00").slice(0, 5)
      : "10:00"
  );
  const [notes, setNotes] = useState(
    defaultOrder ? taskByOrderId.get(defaultOrder.id)?.notes ?? defaultOrder.notes ?? "" : ""
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!orderId && defaultOrder) {
      const existing = taskByOrderId.get(defaultOrder.id);
      setOrderId(defaultOrder.id);
      setStage(existing?.stage ?? orderStatusToProductionStage(defaultOrder.status));
      setScheduledDate(existing?.scheduled_date ?? defaultOrder.delivery_date);
      setScheduledTime((existing?.scheduled_time ?? defaultOrder.delivery_time ?? "10:00").slice(0, 5));
      setNotes(existing?.notes ?? defaultOrder.notes ?? "");
    }
  }, [defaultOrder, orderId, taskByOrderId]);

  const handleSelectOrder = (nextOrderId: string) => {
    setOrderId(nextOrderId);
    const chosen = orders.find(o => o.id === nextOrderId);
    if (!chosen) return;
    const existing = taskByOrderId.get(nextOrderId);
    setStage(existing?.stage ?? orderStatusToProductionStage(chosen.status));
    setScheduledDate(existing?.scheduled_date ?? chosen.delivery_date);
    setScheduledTime((existing?.scheduled_time ?? chosen.delivery_time ?? "10:00").slice(0, 5));
    setNotes(existing?.notes ?? chosen.notes ?? "");
  };

  const selectedHasTask = Boolean(orderId && taskByOrderId.has(orderId));

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const chosen = orders.find(o => o.id === orderId);
    if (!chosen || !scheduledDate) {
      onNotify("Selecione um pedido e informe a data prevista de preparo.");
      return;
    }

    setBusy(true);
    try {
      const nextStatus = productionStageToOrderStatus(stage);
      const taskRes = await upsertProductionTaskForOrder(establishmentId, {
        id: chosen.id,
        delivery_date: scheduledDate,
        delivery_time: scheduledTime || "10:00",
        status: nextStatus,
        notes: notes.trim() || null
      });
      if (taskRes.error) {
        onNotify(`Erro ao salvar tarefa de produção: ${taskRes.error}`);
        return;
      }

      if (chosen.status !== nextStatus) {
        const statusRes = await updateOrderStatus(establishmentId, chosen.id, nextStatus);
        if (statusRes.error) {
          onNotify(`Tarefa salva, mas erro ao atualizar pedido: ${statusRes.error}`);
          return;
        }
      }

      await onSaved();
      onNotify(`Produção do pedido ${chosen.code} registrada em "${stage}".`);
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
            <h2>Gerenciar tarefa de produção</h2>
            <p>Vincule ou atualize o estágio de preparo de um pedido sem duplicar tarefas.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar modal">
            <X size={19} />
          </button>
        </div>

        {orders.length === 0 ? (
          <>
            <div className="soft-note" style={{ marginTop: 0, marginBottom: "16px" }}>
              <ChefHat size={15} /> Não há pedidos cadastrados ainda. Crie uma encomenda primeiro para iniciar a fila da cozinha.
            </div>
            <div className="modal-actions">
              <button type="button" className="outline-btn" onClick={onClose}>
                Fechar
              </button>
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
            </div>
          </>
        ) : (
          <form onSubmit={handleSubmit} noValidate>
            <label>
              Pedido
              <select value={orderId} onChange={e => handleSelectOrder(e.target.value)}>
                {sortedOrders.map(o => (
                  <option key={o.id} value={o.id}>
                    {o.code} — {o.customer_name} ({o.item_summary})
                    {taskByOrderId.has(o.id) ? " · já na produção" : " · sem tarefa"}
                  </option>
                ))}
              </select>
              {selectedHasTask && (
                <span className="field-hint">
                  Este pedido já possui tarefa; salvar atualizará a etapa existente sem duplicar.
                </span>
              )}
            </label>

            <label>
              Etapa de produção
              <select value={stage} onChange={e => setStage(e.target.value as ProductionStage)}>
                {STAGES.map(st => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </label>

            <div className="form-row">
              <label>
                Data prevista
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
              Observações de preparo <span className="field-hint">(opcional)</span>
              <input
                value={notes}
                onChange={e => setNotes(e.target.value)}
                placeholder="Ex.: Recheio sem lactose, finalizar com frutas"
              />
            </label>

            <div className="modal-actions">
              <button type="button" className="outline-btn" onClick={onClose}>
                Cancelar
              </button>
              <button type="submit" className="primary-btn" disabled={busy || !orderId}>
                <Check size={15} /> {busy ? "Salvando..." : "Salvar na produção"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

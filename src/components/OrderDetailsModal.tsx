import { useEffect, useMemo, useState } from "react";
import { Plus, Trash2, X, CreditCard, Package, ClipboardList, Check, Pencil } from "lucide-react";
import type {
  CustomerRecord,
  EstablishmentRole,
  OrderItemRecord,
  OrderRecord,
  OrderStatus,
  PaymentMethod,
  PaymentRecord,
  PaymentStatus
} from "../types/database";
import {
  addOrderItem,
  createPayment,
  deleteOrder,
  deleteOrderItem,
  deletePayment,
  updateOrder,
  updateOrderItem,
  updateOrderStatus,
  updatePaymentStatus,
  type ProductWithInventory
} from "../services";

const PAYMENT_METHODS: PaymentMethod[] = [
  "Pix",
  "Dinheiro",
  "Cartão de crédito",
  "Cartão de débito",
  "Transferência",
  "Outro"
];

const PAYMENT_STATUSES: PaymentStatus[] = ["Pago", "Pendente", "Cancelado", "Estornado"];
const ORDER_STATUSES: OrderStatus[] = ["Confirmado", "Em produção", "Pronto", "Entregue"];

const money = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dateTimeBR = (iso: string) =>
  new Date(iso).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  });

export function OrderDetailsModal({
  order,
  items,
  payments,
  products,
  customers,
  establishmentId,
  userId,
  userRole,
  onClose,
  onUpdated,
  onNotify
}: {
  order: OrderRecord;
  items: OrderItemRecord[];
  payments: PaymentRecord[];
  products: ProductWithInventory[];
  customers: CustomerRecord[];
  establishmentId: string;
  userId: string;
  userRole: EstablishmentRole | null;
  onClose: () => void;
  onUpdated: () => Promise<void>;
  onNotify: (msg: string) => void;
}) {
  const [tab, setTab] = useState<"resumo" | "itens" | "pagamentos">("resumo");
  const [busy, setBusy] = useState(false);

  const isManagerOrOwner = userRole === "owner" || userRole === "manager";
  const isStaff = userRole === "staff";

  // Edição do pedido
  const [customerId, setCustomerId] = useState<string>(order.customer_id ?? "");
  const [customerName, setCustomerName] = useState(order.customer_name);
  const [itemSummary, setItemSummary] = useState(order.item_summary);
  const [deliveryDate, setDeliveryDate] = useState(order.delivery_date);
  const [deliveryTime, setDeliveryTime] = useState(order.delivery_time.slice(0, 5));
  const [amount, setAmount] = useState(String(order.amount));
  const [notes, setNotes] = useState(order.notes ?? "");
  const [orderStatus, setOrderStatus] = useState<OrderStatus>(order.status);
  const [confirmDeleteOrder, setConfirmDeleteOrder] = useState(false);

  // Novo item e edição de itens
  const activeProducts = useMemo(() => products.filter(p => p.product.active), [products]);
  const [newItemProductId, setNewItemProductId] = useState(activeProducts[0]?.product.id ?? "");
  const [newItemQty, setNewItemQty] = useState("1");
  const [newItemPrice, setNewItemPrice] = useState("");
  const [newItemNotes, setNewItemNotes] = useState("");
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editItemQty, setEditItemQty] = useState("");
  const [editItemPrice, setEditItemPrice] = useState("");
  const [editItemNotes, setEditItemNotes] = useState("");
  const [confirmDeleteItemId, setConfirmDeleteItemId] = useState<string | null>(null);

  // Novo pagamento e confirmação
  const [payAmount, setPayAmount] = useState(
    order.pending_amount > 0 ? String(order.pending_amount) : ""
  );
  const [payMethod, setPayMethod] = useState<PaymentMethod>("Pix");
  const [payStatus, setPayStatus] = useState<PaymentStatus>("Pago");
  const [payNotes, setPayNotes] = useState("");
  const [confirmDeletePaymentId, setConfirmDeletePaymentId] = useState<string | null>(null);

  useEffect(() => {
    setCustomerId(order.customer_id ?? "");
    setCustomerName(order.customer_name);
    setItemSummary(order.item_summary);
    setDeliveryDate(order.delivery_date);
    setDeliveryTime(order.delivery_time.slice(0, 5));
    setAmount(String(order.amount));
    setNotes(order.notes ?? "");
    setOrderStatus(order.status);
    setConfirmDeleteOrder(false);
    setEditingItemId(null);
    setConfirmDeleteItemId(null);
    setConfirmDeletePaymentId(null);
  }, [order.id]);

  useEffect(() => {
    setAmount(String(order.amount));
  }, [order.amount]);

  useEffect(() => {
    setOrderStatus(order.status);
  }, [order.status]);

  useEffect(() => {
    setPayAmount(order.pending_amount > 0 ? String(order.pending_amount) : "");
  }, [order.pending_amount, order.id]);

  useEffect(() => {
    if (!newItemProductId && activeProducts[0]?.product.id) {
      setNewItemProductId(activeProducts[0].product.id);
    }
  }, [activeProducts, newItemProductId]);

  const handleSaveOrder = async () => {
    if (!customerName.trim() || !itemSummary.trim() || !deliveryDate) {
      onNotify("Preencha cliente, descrição e data de entrega.");
      return;
    }

    setBusy(true);
    try {
      const canEditDirectAmount = isManagerOrOwner && items.length === 0;
      const res = await updateOrder(
        establishmentId,
        order.id,
        {
          customer_id: customerId || null,
          customer_name: customerName.trim(),
          item_summary: itemSummary.trim(),
          delivery_date: deliveryDate,
          delivery_time: deliveryTime || "10:00",
          amount: canEditDirectAmount ? Math.max(0, Number(amount) || 0) : undefined,
          notes: notes.trim() || null
        },
        userRole
      );

      if (res.error) {
        onNotify(`Erro ao atualizar pedido: ${res.error}`);
        return;
      }

      if (orderStatus !== order.status) {
        const statusRes = await updateOrderStatus(establishmentId, order.id, orderStatus);
        if (statusRes.error) {
          onNotify(`Erro ao atualizar status: ${statusRes.error}`);
          return;
        }
      }

      await onUpdated();
      onNotify("Pedido atualizado com sucesso.");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteOrder = async () => {
    if (!isManagerOrOwner) return;
    if (payments.length > 0) {
      onNotify("Este pedido possui pagamentos registrados no histórico e não pode ser excluído.");
      return;
    }
    setBusy(true);
    try {
      const res = await deleteOrder(establishmentId, order.id);
      if (res.error) {
        onNotify(res.error);
        return;
      }
      await onUpdated();
      onNotify("Pedido removido com sucesso.");
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleAddItem = async () => {
    if (!newItemProductId) {
      onNotify("Selecione um produto do catálogo.");
      return;
    }
    const qty = Number(newItemQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      onNotify("Informe uma quantidade maior que zero.");
      return;
    }

    const selected = products.find(p => p.product.id === newItemProductId)?.product;
    if (!selected) return;

    const customPrice =
      isManagerOrOwner && newItemPrice.trim() !== "" ? Number(newItemPrice) : selected.sale_price;

    setBusy(true);
    try {
      const res = await addOrderItem(
        establishmentId,
        order.id,
        {
          product_id: selected.id,
          product_name: selected.name,
          quantity: Number(qty.toFixed(3)),
          unit_price: customPrice,
          unit_cost: selected.cost_price,
          notes: newItemNotes.trim() || null
        },
        userRole
      );

      if (res.error) {
        onNotify(res.error);
        return;
      }

      setNewItemQty("1");
      setNewItemPrice("");
      setNewItemNotes("");
      await onUpdated();
      onNotify("Item adicionado ao pedido.");
    } finally {
      setBusy(false);
    }
  };

  const startEditingItem = (item: OrderItemRecord) => {
    setConfirmDeleteItemId(null);
    setEditingItemId(item.id);
    setEditItemQty(String(item.quantity));
    setEditItemPrice(String(item.unit_price));
    setEditItemNotes(item.notes ?? "");
  };

  const handleSaveEditedItem = async (item: OrderItemRecord) => {
    const qty = Number(editItemQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      onNotify("Informe uma quantidade maior que zero.");
      return;
    }

    const payload: {
      quantity: number;
      unit_price?: number;
      notes?: string | null;
    } = {
      quantity: Number(qty.toFixed(3)),
      notes: editItemNotes.trim() || null
    };

    if (isManagerOrOwner && editItemPrice.trim() !== "") {
      const parsedPrice = Number(editItemPrice);
      if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
        onNotify("Informe um preço unitário válido.");
        return;
      }
      payload.unit_price = parsedPrice;
    }

    setBusy(true);
    try {
      const res = await updateOrderItem(establishmentId, item.id, payload, userRole);
      if (res.error) {
        onNotify(res.error);
        return;
      }
      setEditingItemId(null);
      await onUpdated();
      onNotify("Item atualizado.");
    } finally {
      setBusy(false);
    }
  };

  const handleStepItemQty = async (item: OrderItemRecord, delta: number) => {
    const nextQty = Number((item.quantity + delta).toFixed(3));
    if (nextQty <= 0) return;

    setBusy(true);
    try {
      const res = await updateOrderItem(
        establishmentId,
        item.id,
        { quantity: nextQty, notes: item.notes },
        userRole
      );
      if (res.error) {
        onNotify(res.error);
        return;
      }
      await onUpdated();
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteItem = async (itemId: string) => {
    if (!isManagerOrOwner) return;
    setBusy(true);
    try {
      const res = await deleteOrderItem(establishmentId, itemId);
      if (res.error) {
        onNotify(res.error);
        return;
      }
      setConfirmDeleteItemId(null);
      await onUpdated();
      onNotify("Item removido do pedido.");
    } finally {
      setBusy(false);
    }
  };

  const handleAddPayment = async () => {
    const val = Number(payAmount);
    if (!Number.isFinite(val) || val <= 0) {
      onNotify("Informe um valor de pagamento maior que zero.");
      return;
    }

    const effectiveStatus: PaymentStatus = isStaff ? "Pago" : payStatus;
    if (effectiveStatus === "Pago" && val > order.pending_amount + 0.001) {
      onNotify(`O valor excede o saldo pendente (${money(order.pending_amount)}).`);
      return;
    }

    setBusy(true);
    try {
      const res = await createPayment(
        establishmentId,
        userId,
        {
          order_id: order.id,
          amount: val,
          payment_method: payMethod,
          status: effectiveStatus,
          notes: payNotes.trim() || null
        },
        userRole
      );

      if (res.error) {
        onNotify(res.error);
        return;
      }

      setPayAmount("");
      setPayNotes("");
      await onUpdated();
      onNotify("Pagamento registrado com sucesso.");
    } finally {
      setBusy(false);
    }
  };

  const handleChangePaymentStatus = async (paymentId: string, nextStatus: PaymentStatus) => {
    if (!isManagerOrOwner) return;
    setBusy(true);
    try {
      const res = await updatePaymentStatus(establishmentId, paymentId, nextStatus);
      if (res.error) {
        onNotify(res.error);
        return;
      }
      await onUpdated();
      onNotify(`Status do pagamento atualizado: ${nextStatus}.`);
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePayment = async (paymentId: string) => {
    if (!isManagerOrOwner) return;
    setBusy(true);
    try {
      const res = await deletePayment(establishmentId, paymentId);
      if (res.error) {
        onNotify(res.error);
        return;
      }
      setConfirmDeletePaymentId(null);
      await onUpdated();
      onNotify("Pagamento removido.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal modal-wide card" onClick={e => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h2>
              Pedido {order.code} · {order.customer_name}
            </h2>
            <p>
              Pagamento: <b>{order.payment_status}</b> · Total {money(Number(order.amount))} · Pago{" "}
              {money(Number(order.paid_amount))} · Pendente {money(Number(order.pending_amount))}
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar modal">
            <X size={19} />
          </button>
        </div>

        <div className="modal-tabs" role="tablist">
          <button
            type="button"
            className={`modal-tab ${tab === "resumo" ? "active" : ""}`}
            onClick={() => setTab("resumo")}
          >
            <ClipboardList size={14} /> Resumo e edição
          </button>
          <button
            type="button"
            className={`modal-tab ${tab === "itens" ? "active" : ""}`}
            onClick={() => setTab("itens")}
          >
            <Package size={14} /> Itens ({items.length})
          </button>
          <button
            type="button"
            className={`modal-tab ${tab === "pagamentos" ? "active" : ""}`}
            onClick={() => setTab("pagamentos")}
          >
            <CreditCard size={14} /> Pagamentos ({payments.length})
          </button>
        </div>

        {tab === "resumo" && (
          <div className="modal-tab-body">
            {customers.length > 0 && (
              <label>
                Cliente cadastrado
                <select
                  value={customerId}
                  onChange={e => {
                    const id = e.target.value;
                    setCustomerId(id);
                    const found = customers.find(c => c.id === id);
                    if (found) setCustomerName(found.name);
                  }}
                >
                  <option value="">Sem vínculo / cliente avulso</option>
                  {customers.map(c => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Nome do cliente
              <input
                value={customerName}
                onChange={e => {
                  const nextName = e.target.value;
                  setCustomerName(nextName);
                  if (customerId) {
                    const linked = customers.find(c => c.id === customerId);
                    if (!linked || linked.name !== nextName) {
                      setCustomerId("");
                    }
                  }
                }}
              />
            </label>
            <label>
              Resumo da encomenda
              <input value={itemSummary} onChange={e => setItemSummary(e.target.value)} />
            </label>
            <div className="form-row">
              <label>
                Data de entrega
                <input type="date" value={deliveryDate} onChange={e => setDeliveryDate(e.target.value)} />
              </label>
              <label>
                Horário
                <input type="time" value={deliveryTime} onChange={e => setDeliveryTime(e.target.value)} />
              </label>
            </div>
            <div className="form-row">
              <label>
                Status do pedido
                <select value={orderStatus} onChange={e => setOrderStatus(e.target.value as OrderStatus)}>
                  {ORDER_STATUSES.map(st => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Valor total (R$)
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={amount}
                  onChange={e => setAmount(e.target.value)}
                  disabled={isStaff || items.length > 0}
                />
                {items.length > 0 && (
                  <span className="field-hint">Calculado automaticamente pelos itens.</span>
                )}
              </label>
            </div>
            <label>
              Observações
              <input
                value={notes}
                onChange={e => setNotes(e.target.value)}
                placeholder="Detalhes de sabor, decoração ou entrega"
              />
            </label>
            {isManagerOrOwner && payments.length > 0 && (
              <div className="soft-note" style={{ marginTop: 0, marginBottom: "14px" }}>
                <CreditCard size={15} /> Este pedido possui {payments.length} pagamento(s) registrado(s) no histórico e não pode ser excluído.
              </div>
            )}
            {confirmDeleteOrder && isManagerOrOwner && payments.length === 0 && (
              <div className="confirm-banner">
                <span>Confirmar exclusão definitiva do pedido <b>{order.code}</b>?</span>
                <div className="modal-actions-group">
                  <button
                    type="button"
                    className="select-btn"
                    onClick={() => setConfirmDeleteOrder(false)}
                    disabled={busy}
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    className="outline-btn danger-btn"
                    onClick={handleDeleteOrder}
                    disabled={busy}
                  >
                    Confirmar exclusão
                  </button>
                </div>
              </div>
            )}
            <div className="modal-actions space-between">
              {isManagerOrOwner ? (
                <button
                  type="button"
                  className="outline-btn danger-btn"
                  onClick={() => setConfirmDeleteOrder(true)}
                  disabled={busy || payments.length > 0 || confirmDeleteOrder}
                  title={
                    payments.length > 0
                      ? "Pedidos com pagamentos registrados no histórico não podem ser excluídos."
                      : undefined
                  }
                >
                  <Trash2 size={15} /> Excluir pedido
                </button>
              ) : (
                <span />
              )}
              <div className="modal-actions-group">
                <button type="button" className="outline-btn" onClick={onClose}>
                  Fechar
                </button>
                <button type="button" className="primary-btn" onClick={handleSaveOrder} disabled={busy}>
                  <Check size={15} /> Salvar alterações
                </button>
              </div>
            </div>
          </div>
        )}

        {tab === "itens" && (
          <div className="modal-tab-body">
            {items.length > 0 ? (
              <div className="sublist">
                {items.map(item => {
                  const isEditingThis = editingItemId === item.id;
                  const isConfirmingDel = confirmDeleteItemId === item.id;
                  return (
                    <div className="sublist-row sublist-row-stack" key={item.id}>
                      <div className="sublist-row-top">
                        <div className="sublist-main">
                          <b>{item.product_name ?? "Produto"}</b>
                          <small>
                            {item.quantity} × {money(Number(item.unit_price))} ={" "}
                            <b>{money(Number(item.subtotal))}</b>
                            {item.notes ? ` · ${item.notes}` : ""}
                          </small>
                        </div>
                        <div className="sublist-actions">
                          <button
                            type="button"
                            className="select-btn"
                            disabled={busy || item.quantity <= 1}
                            onClick={() => void handleStepItemQty(item, -1)}
                          >
                            -1
                          </button>
                          <button
                            type="button"
                            className="select-btn"
                            disabled={busy}
                            onClick={() => void handleStepItemQty(item, 1)}
                          >
                            +1
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            disabled={busy}
                            onClick={() =>
                              isEditingThis ? setEditingItemId(null) : startEditingItem(item)
                            }
                            aria-label="Editar quantidade e observação do item"
                            title="Editar quantidade e observação"
                          >
                            <Pencil size={14} />
                          </button>
                          {isManagerOrOwner && (
                            <button
                              type="button"
                              className="icon-btn"
                              disabled={busy}
                              onClick={() => {
                                setEditingItemId(null);
                                setConfirmDeleteItemId(isConfirmingDel ? null : item.id);
                              }}
                              aria-label="Remover item"
                            >
                              <Trash2 size={15} />
                            </button>
                          )}
                        </div>
                      </div>

                      {isEditingThis && (
                        <div className="sublist-inline-editor">
                          <label>
                            Qtd.
                            <input
                              type="number"
                              min="0.001"
                              step="0.001"
                              value={editItemQty}
                              onChange={e => setEditItemQty(e.target.value)}
                            />
                          </label>
                          {isManagerOrOwner && (
                            <label>
                              Preço unit. (R$)
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={editItemPrice}
                                onChange={e => setEditItemPrice(e.target.value)}
                              />
                            </label>
                          )}
                          <label className="span-wide">
                            Observação do item
                            <input
                              value={editItemNotes}
                              onChange={e => setEditItemNotes(e.target.value)}
                              placeholder="Ex.: Sem lactose, massa branca"
                            />
                          </label>
                          <div className="modal-actions-group">
                            <button
                              type="button"
                              className="select-btn"
                              onClick={() => setEditingItemId(null)}
                              disabled={busy}
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              className="primary-btn compact-btn"
                              onClick={() => void handleSaveEditedItem(item)}
                              disabled={busy}
                            >
                              <Check size={13} /> Salvar
                            </button>
                          </div>
                        </div>
                      )}

                      {isConfirmingDel && isManagerOrOwner && (
                        <div className="confirm-banner compact">
                          <span>Remover este item do pedido?</span>
                          <div className="modal-actions-group">
                            <button
                              type="button"
                              className="select-btn"
                              onClick={() => setConfirmDeleteItemId(null)}
                              disabled={busy}
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              className="outline-btn danger-btn"
                              onClick={() => void handleDeleteItem(item.id)}
                              disabled={busy}
                            >
                              Remover item
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="soft-note" style={{ marginTop: 0, marginBottom: "14px" }}>
                <Package size={15} /> Nenhum item vinculado ainda. Ao adicionar produtos, o total do pedido passa a ser calculado automaticamente.
              </div>
            )}

            {activeProducts.length > 0 ? (
              <div className="subform-box">
                <h4>Adicionar produto do catálogo</h4>
                <div className="form-row">
                  <label>
                    Produto
                    <select
                      value={newItemProductId}
                      onChange={e => setNewItemProductId(e.target.value)}
                    >
                      {activeProducts.map(p => (
                        <option key={p.product.id} value={p.product.id}>
                          {p.product.name} ({money(Number(p.product.sale_price))})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Quantidade
                    <input
                      type="number"
                      min="0.001"
                      step="0.001"
                      value={newItemQty}
                      onChange={e => setNewItemQty(e.target.value)}
                    />
                  </label>
                </div>
                <div className="form-row">
                  {isManagerOrOwner && (
                    <label>
                      Preço unitário (opcional)
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={newItemPrice}
                        onChange={e => setNewItemPrice(e.target.value)}
                        placeholder="Padrão do catálogo"
                      />
                    </label>
                  )}
                  <label>
                    Observação do item
                    <input
                      value={newItemNotes}
                      onChange={e => setNewItemNotes(e.target.value)}
                      placeholder="Ex.: Massa branca"
                    />
                  </label>
                </div>
                <button type="button" className="primary-btn" onClick={handleAddItem} disabled={busy}>
                  <Plus size={15} /> Adicionar item
                </button>
              </div>
            ) : (
              <div className="soft-note">
                <Package size={15} /> Cadastre produtos ativos em "Produtos e estoque" para vinculá-los aos pedidos.
              </div>
            )}
          </div>
        )}

        {tab === "pagamentos" && (
          <div className="modal-tab-body">
            {payments.length > 0 ? (
              <div className="sublist">
                {payments.map(p => {
                  const isConfirmingPay = confirmDeletePaymentId === p.id;
                  return (
                    <div className="sublist-row sublist-row-stack" key={p.id}>
                      <div className="sublist-row-top">
                        <div className="sublist-main">
                          <b>
                            {money(Number(p.amount))} · {p.payment_method}
                          </b>
                          <small>
                            {dateTimeBR(p.payment_date)} · Status: <b>{p.status}</b>
                            {p.notes ? ` · ${p.notes}` : ""}
                          </small>
                        </div>
                        {isManagerOrOwner && (
                          <div className="sublist-actions">
                            <select
                              className="compact-select"
                              value={p.status}
                              disabled={busy}
                              onChange={e =>
                                void handleChangePaymentStatus(p.id, e.target.value as PaymentStatus)
                              }
                            >
                              {PAYMENT_STATUSES.map(st => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="icon-btn"
                              disabled={busy}
                              onClick={() =>
                                setConfirmDeletePaymentId(isConfirmingPay ? null : p.id)
                              }
                              aria-label="Excluir pagamento"
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        )}
                      </div>

                      {isConfirmingPay && isManagerOrOwner && (
                        <div className="confirm-banner compact">
                          <span>Excluir este lançamento de {money(Number(p.amount))}?</span>
                          <div className="modal-actions-group">
                            <button
                              type="button"
                              className="select-btn"
                              onClick={() => setConfirmDeletePaymentId(null)}
                              disabled={busy}
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              className="outline-btn danger-btn"
                              onClick={() => void handleDeletePayment(p.id)}
                              disabled={busy}
                            >
                              Confirmar exclusão
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="soft-note" style={{ marginTop: 0, marginBottom: "14px" }}>
                <CreditCard size={15} /> Nenhum pagamento registrado para este pedido até o momento.
              </div>
            )}

            <div className="subform-box">
              <h4>Registrar pagamento</h4>
              <div className="form-row">
                <label>
                  Valor (R$)
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={payAmount}
                    onChange={e => setPayAmount(e.target.value)}
                    placeholder={`Saldo: ${money(Number(order.pending_amount))}`}
                  />
                </label>
                <label>
                  Forma de pagamento
                  <select
                    value={payMethod}
                    onChange={e => setPayMethod(e.target.value as PaymentMethod)}
                  >
                    {PAYMENT_METHODS.map(m => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="form-row">
                {isManagerOrOwner && (
                  <label>
                    Status
                    <select
                      value={payStatus}
                      onChange={e => setPayStatus(e.target.value as PaymentStatus)}
                    >
                      <option value="Pago">Pago</option>
                      <option value="Pendente">Pendente</option>
                    </select>
                  </label>
                )}
                <label>
                  Observação
                  <input
                    value={payNotes}
                    onChange={e => setPayNotes(e.target.value)}
                    placeholder="Ex.: Sinal de 50%"
                  />
                </label>
              </div>
              {isStaff && (
                <p className="field-hint" style={{ margin: "0 0 12px" }}>
                  Pagamentos registrados por equipe entram automaticamente com status Pago.
                </p>
              )}
              <button type="button" className="primary-btn" onClick={handleAddPayment} disabled={busy}>
                <Plus size={15} /> Registrar pagamento
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

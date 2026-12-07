import { useState, type FormEvent } from "react";
import { ArrowUpRight, Check, Trash2, X } from "lucide-react";
import type { CustomerRecord, EstablishmentRole, OrderRecord } from "../types/database";
import { isValidEmailFormat, isValidPhoneFormat } from "../lib/analytics";
import { createCustomer, deleteCustomer, updateCustomer } from "../services";

const money = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dateBR = (s: string) => new Date(`${s}T12:00:00`).toLocaleDateString("pt-BR");

function deriveInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "CL";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export function CustomerModal({
  establishmentId,
  userRole,
  editingCustomer,
  customerOrders = [],
  onOpenOrder,
  onClose,
  onSaved,
  onNotify
}: {
  establishmentId: string;
  userRole: EstablishmentRole | null;
  editingCustomer: CustomerRecord | null;
  customerOrders?: OrderRecord[];
  onOpenOrder?: (orderId: string) => void;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onNotify: (msg: string) => void;
}) {
  const isManagerOrOwner = userRole === "owner" || userRole === "manager";
  const isEditing = Boolean(editingCustomer);

  const [name, setName] = useState(editingCustomer?.name ?? "");
  const [initials, setInitials] = useState(editingCustomer?.initials ?? "");
  const [phone, setPhone] = useState(editingCustomer?.phone ?? "");
  const [email, setEmail] = useState(editingCustomer?.email ?? "");
  const [sinceLabel, setSinceLabel] = useState(editingCustomer?.since_label ?? "");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleSave = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!name.trim()) {
      onNotify("Informe o nome do cliente.");
      return;
    }

    if (!isValidPhoneFormat(phone)) {
      onNotify("Informe um telefone válido com DDD (entre 8 e 15 dígitos) ou deixe em branco.");
      return;
    }

    if (!isValidEmailFormat(email)) {
      onNotify("Informe um endereço de e-mail válido ou deixe o campo em branco.");
      return;
    }

    const effectiveInitials = (initials.trim() || deriveInitials(name)).slice(0, 3).toUpperCase();

    setBusy(true);
    try {
      const res = editingCustomer
        ? await updateCustomer(establishmentId, editingCustomer.id, {
            name: name.trim(),
            initials: effectiveInitials,
            phone: phone.trim() || null,
            email: email.trim() || null,
            since_label: sinceLabel.trim() || null
          })
        : await createCustomer(establishmentId, {
            name: name.trim(),
            initials: effectiveInitials,
            phone: phone.trim() || null,
            email: email.trim() || null,
            since_label: sinceLabel.trim() || null
          });

      if (res.error) {
        onNotify(res.error);
        return;
      }

      await onSaved();
      onNotify(isEditing ? "Cliente atualizado com sucesso." : "Cliente cadastrado com sucesso.");
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!editingCustomer || !isManagerOrOwner) return;
    setBusy(true);
    try {
      const res = await deleteCustomer(establishmentId, editingCustomer.id);
      if (res.error) {
        onNotify(res.error);
        return;
      }
      await onSaved();
      onNotify("Cliente removido com sucesso. Os pedidos existentes foram mantidos.");
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal modal-wide card" onClick={e => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h2>{isEditing ? "Editar cliente" : "Novo cliente"}</h2>
            <p>Dados cadastrais e histórico automático de pedidos.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar modal">
            <X size={19} />
          </button>
        </div>

        {editingCustomer && (
          <div className="subform-box" style={{ marginBottom: "15px" }}>
            <div className="customer-modal-summary">
              <div>
                <span>Pedidos registrados</span>
                <b>{editingCustomer.total_orders}</b>
              </div>
              <div>
                <span>Total comprado</span>
                <b>{money(Number(editingCustomer.total_spent))}</b>
              </div>
            </div>

            {customerOrders.length > 0 && (
              <div className="customer-orders-history">
                <span className="field-hint" style={{ display: "block", marginBottom: "6px" }}>
                  Histórico de pedidos vinculados ({customerOrders.length})
                </span>
                <div className="sublist" style={{ marginBottom: 0 }}>
                  {customerOrders.slice(0, 6).map(ord => (
                    <div className="sublist-row" key={ord.id}>
                      <div className="sublist-main">
                        <b>
                          {ord.code} · {ord.item_summary}
                        </b>
                        <small>
                          {dateBR(ord.delivery_date)} · {money(Number(ord.amount))} · {ord.status}
                        </small>
                      </div>
                      {onOpenOrder && (
                        <button
                          type="button"
                          className="select-btn"
                          onClick={() => {
                            onClose();
                            onOpenOrder(ord.id);
                          }}
                        >
                          Abrir <ArrowUpRight size={12} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <form onSubmit={handleSave} noValidate>
          <div className="form-row">
            <label>
              Nome completo
              <input
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="Ex.: Mariana Costa"
              />
            </label>
            <label>
              Iniciais <span className="field-hint">(opcional)</span>
              <input
                value={initials}
                maxLength={3}
                onChange={e => setInitials(e.target.value.toUpperCase())}
                placeholder={deriveInitials(name || "CL")}
              />
            </label>
          </div>

          <div className="form-row">
            <label>
              Telefone / WhatsApp
              <input
                value={phone}
                onChange={e => setPhone(e.target.value)}
                placeholder="(11) 99999-0000"
              />
            </label>
            <label>
              E-mail <span className="field-hint">(opcional)</span>
              <input
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="cliente@email.com"
              />
            </label>
          </div>

          {isEditing && (
            <label>
              Observação de cadastro <span className="field-hint">(opcional)</span>
              <input
                value={sinceLabel}
                onChange={e => setSinceLabel(e.target.value)}
                placeholder="Ex.: Cliente desde dez/2026"
              />
            </label>
          )}

          {confirmDelete && isEditing && isManagerOrOwner && (
            <div className="confirm-banner">
              <span>
                Excluir <b>{editingCustomer?.name}</b>? Os pedidos anteriores deste cliente serão mantidos sem vínculo.
              </span>
              <div className="modal-actions-group">
                <button
                  type="button"
                  className="select-btn"
                  onClick={() => setConfirmDelete(false)}
                  disabled={busy}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="outline-btn danger-btn"
                  onClick={handleDelete}
                  disabled={busy}
                >
                  Confirmar exclusão
                </button>
              </div>
            </div>
          )}

          <div className="modal-actions space-between">
            {isEditing && isManagerOrOwner ? (
              <button
                type="button"
                className="outline-btn danger-btn"
                onClick={() => setConfirmDelete(true)}
                disabled={busy || confirmDelete}
              >
                <Trash2 size={15} /> Excluir cliente
              </button>
            ) : (
              <span />
            )}
            <div className="modal-actions-group">
              <button type="button" className="outline-btn" onClick={onClose}>
                Cancelar
              </button>
              <button type="submit" className="primary-btn" disabled={busy}>
                <Check size={15} /> {busy ? "Salvando..." : isEditing ? "Salvar cliente" : "Cadastrar cliente"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

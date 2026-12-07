import { useState, type FormEvent } from "react";
import { Check, Trash2, X } from "lucide-react";
import type { ExpenseRecord } from "../types/database";
import { getLocalDateIso } from "../lib/analytics";
import { createExpense, deleteExpense, updateExpense } from "../services";

const EXPENSE_CATEGORIES = [
  "Insumos",
  "Embalagens",
  "Energia e Gás",
  "Entregas e Frete",
  "Marketing",
  "Equipamentos",
  "Aluguel e Taxas",
  "Outros"
];

const PAYMENT_METHODS = [
  "Pix",
  "Dinheiro",
  "Cartão de débito",
  "Cartão de crédito",
  "Transferência",
  "Boleto",
  "Outro"
];

export function ExpenseModal({
  establishmentId,
  userId,
  editingExpense,
  onClose,
  onSaved,
  onNotify
}: {
  establishmentId: string;
  userId: string;
  editingExpense: ExpenseRecord | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onNotify: (msg: string) => void;
}) {
  const isEditing = Boolean(editingExpense);

  const [description, setDescription] = useState(editingExpense?.description ?? "");
  const [category, setCategory] = useState(editingExpense?.category ?? "Insumos");
  const [amount, setAmount] = useState(editingExpense ? String(editingExpense.amount) : "");
  const [expenseDate, setExpenseDate] = useState(
    editingExpense?.expense_date ?? getLocalDateIso()
  );
  const [paymentMethod, setPaymentMethod] = useState(editingExpense?.payment_method ?? "Pix");
  const [notes, setNotes] = useState(editingExpense?.notes ?? "");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleSave = async (e?: FormEvent) => {
    e?.preventDefault();
    const val = Number(amount);
    if (!description.trim() || !category.trim() || !expenseDate || !Number.isFinite(val) || val <= 0) {
      onNotify("Preencha descrição, categoria, data e um valor maior que zero.");
      return;
    }

    setBusy(true);
    try {
      const res = editingExpense
        ? await updateExpense(establishmentId, editingExpense.id, {
            description: description.trim(),
            category: category.trim(),
            amount: val,
            expense_date: expenseDate,
            payment_method: paymentMethod || null,
            notes: notes.trim() || null
          })
        : await createExpense(establishmentId, userId, {
            description: description.trim(),
            category: category.trim(),
            amount: val,
            expense_date: expenseDate,
            payment_method: paymentMethod || null,
            notes: notes.trim() || null
          });

      if (res.error) {
        onNotify(res.error);
        return;
      }

      await onSaved();
      onNotify(isEditing ? "Despesa atualizada." : "Despesa registrada com sucesso.");
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!editingExpense) return;
    setBusy(true);
    try {
      const res = await deleteExpense(establishmentId, editingExpense.id);
      if (res.error) {
        onNotify(res.error);
        return;
      }
      await onSaved();
      onNotify("Despesa excluída.");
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
            <h2>{isEditing ? "Editar despesa" : "Nova despesa"}</h2>
            <p>Registre custos operacionais para cálculo real do lucro líquido.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar modal">
            <X size={19} />
          </button>
        </div>

        <form onSubmit={handleSave}>
          <label>
            Descrição da despesa
            <input
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="Ex.: Compra de chocolate nobre e embalagens"
            />
          </label>

          <div className="form-row">
            <label>
              Categoria
              <select value={category} onChange={e => setCategory(e.target.value)}>
                {!EXPENSE_CATEGORIES.includes(category) && <option value={category}>{category}</option>}
                {EXPENSE_CATEGORIES.map(c => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Valor (R$)
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={amount}
                onChange={e => setAmount(e.target.value)}
                placeholder="0,00"
              />
            </label>
          </div>

          <div className="form-row">
            <label>
              Data
              <input
                type="date"
                value={expenseDate}
                onChange={e => setExpenseDate(e.target.value)}
              />
            </label>
            <label>
              Forma de pagamento
              <select value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)}>
                {PAYMENT_METHODS.map(m => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label>
            Observações <span className="field-hint">(opcional)</span>
            <input
              value={notes}
              onChange={e => setNotes(e.target.value)}
              placeholder="Fornecedor, nota fiscal ou referência"
            />
          </label>

          {confirmDelete && isEditing && (
            <div className="confirm-banner">
              <span>Confirmar exclusão da despesa <b>{editingExpense?.description}</b>?</span>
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
            {isEditing ? (
              <button
                type="button"
                className="outline-btn danger-btn"
                onClick={() => setConfirmDelete(true)}
                disabled={busy || confirmDelete}
              >
                <Trash2 size={15} /> Excluir despesa
              </button>
            ) : (
              <span />
            )}
            <div className="modal-actions-group">
              <button type="button" className="outline-btn" onClick={onClose}>
                Cancelar
              </button>
              <button type="submit" className="primary-btn" disabled={busy}>
                <Check size={15} /> {busy ? "Salvando..." : isEditing ? "Salvar alterações" : "Registrar despesa"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

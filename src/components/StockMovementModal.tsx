import { useEffect, useState, type FormEvent } from "react";
import { Check, Package, Plus, X } from "lucide-react";
import { updateInventoryQuantity, type ProductWithInventory } from "../services";

type MovementType = "in" | "out" | "set";

export function StockMovementModal({
  establishmentId,
  products,
  initialProductId,
  onClose,
  onSaved,
  onNotify,
  onOpenNewProduct
}: {
  establishmentId: string;
  products: ProductWithInventory[];
  initialProductId?: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onNotify: (msg: string) => void;
  onOpenNewProduct?: () => void;
}) {
  const itemsWithInventory = products.filter(p => p.inventory !== null);
  const [selectedProductId, setSelectedProductId] = useState(
    initialProductId ?? itemsWithInventory[0]?.product.id ?? ""
  );
  const [movementType, setMovementType] = useState<MovementType>("in");
  const [amountInput, setAmountInput] = useState("1");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!selectedProductId && itemsWithInventory[0]?.product.id) {
      setSelectedProductId(itemsWithInventory[0].product.id);
    }
  }, [itemsWithInventory, selectedProductId]);

  const selectedItem = itemsWithInventory.find(p => p.product.id === selectedProductId) ?? null;
  const currentQty = Number(selectedItem?.inventory?.quantity ?? 0);
  const parsedAmount = Number(amountInput.replace(",", "."));
  const isAmountValid = Number.isFinite(parsedAmount) && (movementType === "set" ? parsedAmount >= 0 : parsedAmount > 0);

  const previewNextQty = !isAmountValid
    ? currentQty
    : movementType === "in"
    ? Number((currentQty + parsedAmount).toFixed(3))
    : movementType === "out"
    ? Math.max(0, Number((currentQty - parsedAmount).toFixed(3)))
    : Number(parsedAmount.toFixed(3));

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedItem || !selectedItem.inventory) {
      onNotify("Selecione um item com controle de estoque.");
      return;
    }
    if (!isAmountValid) {
      onNotify(
        movementType === "set"
          ? "Informe uma quantidade válida (zero ou maior)."
          : "Informe uma quantidade maior que zero para movimentar."
      );
      return;
    }

    setBusy(true);
    try {
      const res = await updateInventoryQuantity(establishmentId, selectedItem.inventory.id, previewNextQty);

      if (res.error) {
        onNotify(`Erro ao atualizar estoque: ${res.error}`);
        return;
      }

      await onSaved();
      onNotify(
        `Estoque de ${selectedItem.product.name} atualizado para ${previewNextQty} ${selectedItem.product.unit}.`
      );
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
            <h2>Movimentar estoque</h2>
            <p>Registre entrada, saída ou ajuste direto da quantidade disponível.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar modal">
            <X size={19} />
          </button>
        </div>

        {itemsWithInventory.length === 0 ? (
          <>
            <div className="soft-note" style={{ marginTop: 0, marginBottom: "16px" }}>
              <Package size={15} /> Ainda não há produtos ou insumos cadastrados no estoque.
            </div>
            <div className="modal-actions">
              <button type="button" className="outline-btn" onClick={onClose}>
                Fechar
              </button>
              {onOpenNewProduct && (
                <button
                  type="button"
                  className="primary-btn"
                  onClick={() => {
                    onClose();
                    onOpenNewProduct();
                  }}
                >
                  <Plus size={15} /> Cadastrar primeiro produto
                </button>
              )}
            </div>
          </>
        ) : (
          <form onSubmit={handleSubmit} noValidate>
            <label>
              Produto ou insumo
              <select
                value={selectedProductId}
                onChange={e => setSelectedProductId(e.target.value)}
              >
                {itemsWithInventory.map(item => (
                  <option key={item.product.id} value={item.product.id}>
                    {item.product.name} ({item.inventory?.quantity ?? 0} {item.product.unit})
                  </option>
                ))}
              </select>
            </label>

            {selectedItem?.inventory && (
              <div className="subform-box" style={{ marginBottom: "14px" }}>
                <div className="customer-modal-summary">
                  <div>
                    <span>Saldo atual</span>
                    <b>
                      {currentQty} {selectedItem.product.unit}
                    </b>
                  </div>
                  <div>
                    <span>Novo saldo previsto</span>
                    <b>
                      {previewNextQty} {selectedItem.product.unit}
                    </b>
                  </div>
                </div>
                <span className="field-hint" style={{ display: "block", marginTop: "8px" }}>
                  Mínimo: {selectedItem.inventory.min_quantity} {selectedItem.product.unit}
                  {selectedItem.inventory.max_quantity !== null
                    ? ` · Máximo: ${selectedItem.inventory.max_quantity} ${selectedItem.product.unit}`
                    : " · Sem limite máximo"}
                </span>
              </div>
            )}

            <div className="form-row">
              <label>
                Tipo de movimentação
                <select
                  value={movementType}
                  onChange={e => setMovementType(e.target.value as MovementType)}
                >
                  <option value="in">Entrada (+ adicionar)</option>
                  <option value="out">Saída (- baixar)</option>
                  <option value="set">Definir saldo exato (=)</option>
                </select>
              </label>
              <label>
                Quantidade ({selectedItem?.product.unit ?? "un."})
                <input
                  type="number"
                  min={movementType === "set" ? "0" : "0.001"}
                  step="0.001"
                  value={amountInput}
                  onChange={e => setAmountInput(e.target.value)}
                />
              </label>
            </div>

            <div className="modal-actions space-between">
              {onOpenNewProduct ? (
                <button
                  type="button"
                  className="outline-btn"
                  onClick={() => {
                    onClose();
                    onOpenNewProduct();
                  }}
                >
                  <Plus size={15} /> Novo produto / insumo
                </button>
              ) : (
                <span />
              )}
              <div className="modal-actions-group">
                <button type="button" className="outline-btn" onClick={onClose}>
                  Cancelar
                </button>
                <button type="submit" className="primary-btn" disabled={busy || !isAmountValid}>
                  <Check size={15} /> {busy ? "Salvando..." : "Atualizar estoque"}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

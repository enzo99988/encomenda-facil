import { useState, type FormEvent } from "react";
import { AlertTriangle, Check, Lock, Trash2, X } from "lucide-react";
import type { EstablishmentRole } from "../types/database";
import {
  createProductWithInventory,
  deleteProduct,
  ensureInventoryItem,
  updateInventoryLimits,
  updateInventoryQuantity,
  updateProduct,
  type ProductWithInventory
} from "../services";

const DEFAULT_CATEGORIES = ["Bolos", "Doces", "Tortas", "Salgados", "Insumos", "Embalagens", "Outros"];
const DEFAULT_UNITS = ["un.", "kg", "g", "L", "ml", "cx.", "pct."];
const INACTIVE_BY_DEFAULT_CATEGORIES = new Set(["Insumos", "Embalagens"]);

export function ProductInventoryModal({
  establishmentId,
  userRole,
  editingItem,
  onClose,
  onSaved,
  onNotify
}: {
  establishmentId: string;
  userRole: EstablishmentRole | null;
  editingItem: ProductWithInventory | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onNotify: (msg: string) => void;
}) {
  const isStaff = userRole === "staff";
  const isManagerOrOwner = userRole === "owner" || userRole === "manager";
  const isEditing = Boolean(editingItem);

  const initialCategory = editingItem?.product.category ?? "Bolos";
  const [name, setName] = useState(editingItem?.product.name ?? "");
  const [category, setCategory] = useState(initialCategory);
  const [unit, setUnit] = useState(editingItem?.product.unit ?? "un.");
  const [costPrice, setCostPrice] = useState(String(editingItem?.product.cost_price ?? 0));
  const [salePrice, setSalePrice] = useState(String(editingItem?.product.sale_price ?? 0));
  const [active, setActive] = useState(
    editingItem
      ? editingItem.product.active
      : !INACTIVE_BY_DEFAULT_CATEGORIES.has(initialCategory)
  );
  const [activeTouched, setActiveTouched] = useState(false);

  const [quantity, setQuantity] = useState(String(editingItem?.inventory?.quantity ?? 0));
  const [minQuantity, setMinQuantity] = useState(String(editingItem?.inventory?.min_quantity ?? 5));
  const [maxQuantity, setMaxQuantity] = useState(
    editingItem?.inventory?.max_quantity !== null && editingItem?.inventory?.max_quantity !== undefined
      ? String(editingItem.inventory.max_quantity)
      : ""
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  const minParsed = Number(minQuantity);
  const maxTrimmed = maxQuantity.trim();
  const maxParsed = maxTrimmed !== "" ? Number(maxTrimmed) : null;
  const hasInvalidMaxLimit =
    !isStaff &&
    maxParsed !== null &&
    (!Number.isFinite(maxParsed) ||
      maxParsed < 0 ||
      (Number.isFinite(minParsed) && maxParsed < Math.max(0, minParsed)));

  const handleCategoryChange = (nextCategory: string) => {
    setCategory(nextCategory);
    if (!isEditing && !activeTouched) {
      setActive(!INACTIVE_BY_DEFAULT_CATEGORIES.has(nextCategory));
    }
  };

  const handleSave = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!editingItem && isStaff) {
      onNotify("Apenas proprietários e gerentes podem cadastrar novos produtos.");
      return;
    }

    const parsedQty = Number(quantity);
    if (!Number.isFinite(parsedQty) || parsedQty < 0) {
      onNotify("Informe uma quantidade atual válida (maior ou igual a zero).");
      return;
    }
    const qtyNum = Number(parsedQty.toFixed(3));

    if (isStaff && editingItem) {
      if (!editingItem.inventory) {
        onNotify("Este item ainda não possui controle de estoque criado por um gerente.");
        return;
      }
      setBusy(true);
      try {
        const res = await updateInventoryQuantity(establishmentId, editingItem.inventory.id, qtyNum);
        if (res.error) {
          onNotify(res.error);
          return;
        }
        await onSaved();
        onNotify("Quantidade em estoque atualizada.");
        onClose();
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!name.trim() || !category.trim()) {
      onNotify("Informe o nome e a categoria do produto.");
      return;
    }

    const costNum = Math.max(0, Number(costPrice) || 0);
    const saleNum = Math.max(0, Number(salePrice) || 0);
    const minNum = Math.max(0, Number(minQuantity) || 0);

    if (maxTrimmed !== "") {
      if (maxParsed === null || !Number.isFinite(maxParsed) || maxParsed < 0) {
        onNotify("Informe um valor válido para o estoque máximo.");
        return;
      }
      if (maxParsed < minNum) {
        onNotify("O estoque máximo não pode ser inferior ao estoque mínimo.");
        return;
      }
    }

    const maxNum = maxParsed;

    setBusy(true);
    try {
      if (!editingItem) {
        const createPayload = {
          name: name.trim(),
          category: category.trim(),
          unit: unit.trim() || "un.",
          cost_price: costNum,
          sale_price: saleNum,
          quantity: qtyNum,
          min_quantity: minNum,
          max_quantity: maxNum,
          active
        };
        const res = await createProductWithInventory(establishmentId, createPayload);
        if (res.error) {
          onNotify(res.error);
          return;
        }
        await onSaved();
        onNotify("Produto e estoque cadastrados com sucesso.");
        onClose();
        return;
      }

      const prodPayload = {
        name: name.trim(),
        category: category.trim(),
        unit: unit.trim() || "un.",
        cost_price: costNum,
        sale_price: saleNum,
        active
      };
      const prodRes = await updateProduct(establishmentId, editingItem.product.id, prodPayload);

      if (prodRes.error) {
        onNotify(prodRes.error);
        return;
      }

      const invPayload = {
        quantity: qtyNum,
        min_quantity: minNum,
        max_quantity: maxNum
      };
      if (editingItem.inventory) {
        const invRes = await updateInventoryLimits(establishmentId, editingItem.inventory.id, invPayload);
        if (invRes.error) {
          onNotify(invRes.error);
          return;
        }
      } else {
        const invRes = await ensureInventoryItem(establishmentId, editingItem.product.id, invPayload);
        if (invRes.error) {
          onNotify(invRes.error);
          return;
        }
      }

      await onSaved();
      onNotify("Produto e limites de estoque atualizados.");
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!editingItem || !isManagerOrOwner) return;
    setBusy(true);
    try {
      const res = await deleteProduct(establishmentId, editingItem.product.id);
      if (res.error) {
        onNotify(res.error);
        return;
      }
      await onSaved();
      onNotify("Produto removido com sucesso.");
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
            <h2>{isEditing ? "Editar produto e estoque" : "Novo produto"}</h2>
            <p>
              {isStaff
                ? "Atualize a quantidade disponível em estoque."
                : "Configure preço, custo e limites mínimo e máximo de estoque."}
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar modal">
            <X size={19} />
          </button>
        </div>

        {isStaff && (
          <div className="soft-note" style={{ marginTop: 0, marginBottom: "14px" }}>
            <Lock size={15} /> Perfis de equipe alteram apenas a quantidade atual em estoque. Preços, custos e limites são gerenciados pelo proprietário ou gerente.
          </div>
        )}

        <form onSubmit={handleSave}>
          <label>
            Nome do produto ou insumo
            <input
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Ex.: Bolo Red Velvet 2kg"
              disabled={isStaff}
            />
          </label>

          <div className="form-row">
            <label>
              Categoria
              <select
                value={category}
                onChange={e => handleCategoryChange(e.target.value)}
                disabled={isStaff}
              >
                {!DEFAULT_CATEGORIES.includes(category) && <option value={category}>{category}</option>}
                {DEFAULT_CATEGORIES.map(c => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Unidade de medida
              <select value={unit} onChange={e => setUnit(e.target.value)} disabled={isStaff}>
                {!DEFAULT_UNITS.includes(unit) && <option value={unit}>{unit}</option>}
                {DEFAULT_UNITS.map(u => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {isStaff ? (
            <label>
              Preço de venda (R$)
              <input
                type="number"
                min="0"
                step="0.01"
                value={salePrice}
                onChange={e => setSalePrice(e.target.value)}
                disabled
              />
            </label>
          ) : (
            <div className="form-row">
              <label>
                Preço de custo (R$)
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={costPrice}
                  onChange={e => setCostPrice(e.target.value)}
                />
              </label>
              <label>
                Preço de venda (R$)
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={salePrice}
                  onChange={e => setSalePrice(e.target.value)}
                />
              </label>
            </div>
          )}

          <div className="form-row three-cols">
            <label>
              Quantidade atual
              <input
                type="number"
                min="0"
                step="0.001"
                value={quantity}
                onChange={e => setQuantity(e.target.value)}
              />
            </label>
            <label>
              Estoque mínimo
              <input
                type="number"
                min="0"
                step="0.001"
                value={minQuantity}
                onChange={e => setMinQuantity(e.target.value)}
                disabled={isStaff}
              />
            </label>
            <label>
              Estoque máximo <span className="field-hint">(opcional)</span>
              <input
                type="number"
                min="0"
                step="0.001"
                value={maxQuantity}
                onChange={e => setMaxQuantity(e.target.value)}
                placeholder="Sem limite"
                disabled={isStaff}
              />
            </label>
          </div>

          {hasInvalidMaxLimit && (
            <div className="field-warning">
              <AlertTriangle size={14} />
              <span>O estoque máximo deve ser maior ou igual ao estoque mínimo ({Math.max(0, minParsed || 0)}).</span>
            </div>
          )}

          {isManagerOrOwner && (
            <label className="checkbox-inline">
              <input
                type="checkbox"
                checked={active}
                onChange={e => {
                  setActiveTouched(true);
                  setActive(e.target.checked);
                }}
              />
              <span>Produto ativo no catálogo para novos pedidos</span>
            </label>
          )}

          {confirmDelete && isEditing && isManagerOrOwner && (
            <div className="confirm-banner">
              <span>Excluir <b>{editingItem?.product.name}</b> do catálogo e do estoque?</span>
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
                <Trash2 size={15} /> Excluir produto
              </button>
            ) : (
              <span />
            )}
            <div className="modal-actions-group">
              <button type="button" className="outline-btn" onClick={onClose}>
                Cancelar
              </button>
              <button
                type="submit"
                className="primary-btn"
                disabled={busy || hasInvalidMaxLimit}
              >
                <Check size={15} /> {busy ? "Salvando..." : isEditing ? "Salvar alterações" : "Cadastrar produto"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

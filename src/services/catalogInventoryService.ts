import type {
  InventoryAlertView,
  InventoryItemRecord,
  ProductRecord
} from "../types/database";
import { isLocalDataMode } from "../lib/dataMode";
import {
  buildInventoryAlerts,
  computeStockLevel,
  enqueueLocalRead,
  enqueueLocalWrite,
  generateLocalUuid,
  nowIso
} from "../lib/local/localStore";
import { formatSupabaseError, requireSupabaseClient, type ServiceResult } from "./serviceUtils";

export type ProductWithInventory = {
  product: ProductRecord;
  inventory: InventoryItemRecord | null;
};

export async function listProductsWithInventory(
  establishmentId: string
): Promise<ServiceResult<ProductWithInventory[]>> {
  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalRead(db => {
        const invByProduct = new Map(
          db.inventory_items
            .filter(inv => inv.establishment_id === establishmentId)
            .map(inv => [inv.product_id, inv])
        );
        return db.products
          .filter(p => p.establishment_id === establishmentId)
          .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))
          .map(p => ({
            product: {
              ...p,
              cost_price: Number(p.cost_price ?? 0),
              sale_price: Number(p.sale_price ?? 0),
              unit: p.unit || "un."
            },
            inventory: invByProduct.get(p.id) ?? null
          }));
      });
      return { data };
    } catch (err) {
      return {
        data: [],
        error: err instanceof Error ? err.message : "Erro ao carregar produtos e estoque."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: [], error: clientError };
  }

  const [{ data: productRows, error: prodError }, { data: stockRows, error: stockError }] =
    await Promise.all([
      client
        .from("products")
        .select("*")
        .eq("establishment_id", establishmentId)
        .order("name", { ascending: true }),
      client.from("inventory_items").select("*").eq("establishment_id", establishmentId)
    ]);

  if (prodError || stockError) {
    return {
      data: [],
      error: formatSupabaseError(prodError ?? stockError)
    };
  }

  const stockByProduct = new Map<string, InventoryItemRecord>();
  for (const row of stockRows ?? []) {
    stockByProduct.set(row.product_id, row);
  }

  const combined: ProductWithInventory[] = (productRows ?? []).map(row => ({
    product: {
      ...row,
      cost_price: "cost_price" in row && row.cost_price !== null && row.cost_price !== undefined ? Number(row.cost_price) : 0,
      sale_price: "sale_price" in row && row.sale_price !== null && row.sale_price !== undefined ? Number(row.sale_price) : 0,
      unit: row.unit || "un."
    },
    inventory: stockByProduct.get(row.id) ?? null
  }));

  return { data: combined };
}

export async function listInventoryAlerts(
  establishmentId: string
): Promise<ServiceResult<InventoryAlertView[]>> {
  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalRead(db => buildInventoryAlerts(db, establishmentId));
      return { data };
    } catch (err) {
      return {
        data: [],
        error: err instanceof Error ? err.message : "Erro ao carregar alertas de estoque."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: [], error: clientError };
  }

  const { data, error } = await client
    .from("inventory_alerts")
    .select("*")
    .eq("establishment_id", establishmentId)
    .neq("level", "ok")
    .order("updated_at", { ascending: false });

  if (error) {
    return { data: [], error: formatSupabaseError(error) };
  }
  return { data: data ?? [] };
}

function normalizeStockLimits(
  minQuantity: number,
  maxQuantity?: number | null
): { minQty: number; maxQty: number | null; error?: string } {
  const minQty = Math.max(0, Number(minQuantity) || 0);
  if (maxQuantity === undefined || maxQuantity === null) {
    return { minQty, maxQty: null };
  }
  const parsedMax = Number(maxQuantity);
  if (!Number.isFinite(parsedMax) || parsedMax < 0) {
    return {
      minQty,
      maxQty: null,
      error: "Informe um estoque máximo válido (maior ou igual a zero)."
    };
  }
  if (parsedMax < minQty) {
    return {
      minQty,
      maxQty: null,
      error: "O estoque máximo não pode ser inferior ao estoque mínimo."
    };
  }
  return { minQty, maxQty: parsedMax };
}

export async function createProductWithInventory(
  establishmentId: string,
  payload: {
    name: string;
    category: string;
    unit: string;
    cost_price: number;
    sale_price: number;
    quantity: number;
    min_quantity: number;
    max_quantity?: number | null;
    active?: boolean;
  }
): Promise<ServiceResult<ProductWithInventory | null>> {
  const limits = normalizeStockLimits(payload.min_quantity, payload.max_quantity);
  if (limits.error) {
    return { data: null, error: limits.error };
  }

  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalWrite(db => {
        const ts = nowIso();
        const product: ProductRecord = {
          id: generateLocalUuid(),
          establishment_id: establishmentId,
          name: payload.name.trim(),
          category: payload.category.trim(),
          unit: payload.unit.trim() || "un.",
          cost_price: Math.max(0, Number(payload.cost_price) || 0),
          sale_price: Math.max(0, Number(payload.sale_price) || 0),
          active: payload.active ?? true,
          created_at: ts,
          updated_at: ts
        };
        const qty = Math.max(0, Number(payload.quantity) || 0);
        const inventory: InventoryItemRecord = {
          id: generateLocalUuid(),
          establishment_id: establishmentId,
          product_id: product.id,
          quantity: qty,
          min_quantity: limits.minQty,
          max_quantity: limits.maxQty,
          level: computeStockLevel(qty, limits.minQty, limits.maxQty),
          updated_at: ts
        };
        db.products.push(product);
        db.inventory_items.push(inventory);
        return { product, inventory };
      });
      return { data };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : "Erro ao cadastrar produto."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const { data: product, error: prodError } = await client
    .from("products")
    .insert({
      establishment_id: establishmentId,
      name: payload.name.trim(),
      category: payload.category.trim(),
      unit: payload.unit.trim() || "un.",
      cost_price: Math.max(0, Number(payload.cost_price) || 0),
      sale_price: Math.max(0, Number(payload.sale_price) || 0),
      active: payload.active ?? true
    })
    .select("*")
    .single();

  if (prodError || !product) {
    return { data: null, error: formatSupabaseError(prodError) };
  }

  const { data: inventory, error: invError } = await client
    .from("inventory_items")
    .insert({
      establishment_id: establishmentId,
      product_id: product.id,
      quantity: Math.max(0, Number(payload.quantity) || 0),
      min_quantity: limits.minQty,
      max_quantity: limits.maxQty
    })
    .select("*")
    .single();

  if (invError) {
    await client
      .from("products")
      .delete()
      .eq("establishment_id", establishmentId)
      .eq("id", product.id);
    return { data: null, error: formatSupabaseError(invError) };
  }

  return { data: { product, inventory } };
}

export async function updateProduct(
  establishmentId: string,
  productId: string,
  payload: {
    name: string;
    category: string;
    unit: string;
    cost_price: number;
    sale_price: number;
    active?: boolean;
  }
): Promise<ServiceResult<ProductRecord | null>> {
  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalWrite(db => {
        const product = db.products.find(
          p => p.establishment_id === establishmentId && p.id === productId
        );
        if (!product) {
          throw new Error("Produto não encontrado neste estabelecimento.");
        }
        product.name = payload.name.trim();
        product.category = payload.category.trim();
        product.unit = payload.unit.trim() || "un.";
        product.cost_price = Math.max(0, Number(payload.cost_price) || 0);
        product.sale_price = Math.max(0, Number(payload.sale_price) || 0);
        product.active = payload.active ?? true;
        product.updated_at = nowIso();
        return product;
      });
      return { data };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : "Erro ao atualizar produto."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const { data, error } = await client
    .from("products")
    .update({
      name: payload.name.trim(),
      category: payload.category.trim(),
      unit: payload.unit.trim() || "un.",
      cost_price: Math.max(0, Number(payload.cost_price) || 0),
      sale_price: Math.max(0, Number(payload.sale_price) || 0),
      active: payload.active ?? true
    })
    .eq("establishment_id", establishmentId)
    .eq("id", productId)
    .select("*")
    .single();

  if (error) {
    return { data: null, error: formatSupabaseError(error) };
  }
  return { data };
}

export async function deleteProduct(
  establishmentId: string,
  productId: string
): Promise<ServiceResult<boolean>> {
  if (isLocalDataMode()) {
    try {
      await enqueueLocalWrite(db => {
        const hasOrderLink = db.order_items.some(
          item => item.establishment_id === establishmentId && item.product_id === productId
        );
        if (hasOrderLink) {
          throw new Error(
            "Este produto possui vínculos em pedidos e não pode ser removido."
          );
        }
        const prodIndex = db.products.findIndex(
          p => p.establishment_id === establishmentId && p.id === productId
        );
        if (prodIndex < 0) {
          throw new Error("Produto não encontrado neste estabelecimento.");
        }
        db.products.splice(prodIndex, 1);
        db.inventory_items = db.inventory_items.filter(
          inv => !(inv.establishment_id === establishmentId && inv.product_id === productId)
        );
      });
      return { data: true };
    } catch (err) {
      return {
        data: false,
        error: err instanceof Error ? err.message : "Não foi possível excluir o produto."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: false, error: clientError };
  }

  const { error } = await client
    .from("products")
    .delete()
    .eq("establishment_id", establishmentId)
    .eq("id", productId);

  if (error) {
    return { data: false, error: formatSupabaseError(error) };
  }
  return { data: true };
}

export async function updateInventoryQuantity(
  establishmentId: string,
  inventoryItemId: string,
  quantity: number
): Promise<ServiceResult<InventoryItemRecord | null>> {
  const nextQty = Math.max(0, Number(quantity) || 0);

  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalWrite(db => {
        const inv = db.inventory_items.find(
          item => item.establishment_id === establishmentId && item.id === inventoryItemId
        );
        if (!inv) {
          throw new Error("Item de estoque não encontrado.");
        }
        inv.quantity = nextQty;
        inv.level = computeStockLevel(inv.quantity, inv.min_quantity, inv.max_quantity);
        inv.updated_at = nowIso();
        return inv;
      });
      return { data };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : "Erro ao atualizar quantidade em estoque."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const { data, error } = await client
    .from("inventory_items")
    .update({ quantity: nextQty })
    .eq("establishment_id", establishmentId)
    .eq("id", inventoryItemId)
    .select("*")
    .single();

  if (error) {
    return { data: null, error: formatSupabaseError(error) };
  }
  return { data };
}

export async function updateInventoryLimits(
  establishmentId: string,
  inventoryItemId: string,
  payload: {
    quantity: number;
    min_quantity: number;
    max_quantity: number | null;
  }
): Promise<ServiceResult<InventoryItemRecord | null>> {
  const limits = normalizeStockLimits(payload.min_quantity, payload.max_quantity);
  if (limits.error) {
    return { data: null, error: limits.error };
  }
  const nextQty = Math.max(0, Number(payload.quantity) || 0);

  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalWrite(db => {
        const inv = db.inventory_items.find(
          item => item.establishment_id === establishmentId && item.id === inventoryItemId
        );
        if (!inv) {
          throw new Error("Item de estoque não encontrado.");
        }
        inv.quantity = nextQty;
        inv.min_quantity = limits.minQty;
        inv.max_quantity = limits.maxQty;
        inv.level = computeStockLevel(inv.quantity, inv.min_quantity, inv.max_quantity);
        inv.updated_at = nowIso();
        return inv;
      });
      return { data };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : "Erro ao atualizar limites de estoque."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const { data, error } = await client
    .from("inventory_items")
    .update({
      quantity: nextQty,
      min_quantity: limits.minQty,
      max_quantity: limits.maxQty
    })
    .eq("establishment_id", establishmentId)
    .eq("id", inventoryItemId)
    .select("*")
    .single();

  if (error) {
    return { data: null, error: formatSupabaseError(error) };
  }
  return { data };
}

export async function ensureInventoryItem(
  establishmentId: string,
  productId: string,
  payload: {
    quantity: number;
    min_quantity: number;
    max_quantity: number | null;
  }
): Promise<ServiceResult<InventoryItemRecord | null>> {
  const limits = normalizeStockLimits(payload.min_quantity, payload.max_quantity);
  if (limits.error) {
    return { data: null, error: limits.error };
  }
  const nextQty = Math.max(0, Number(payload.quantity) || 0);

  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalWrite(db => {
        const ts = nowIso();
        let inv = db.inventory_items.find(
          item => item.establishment_id === establishmentId && item.product_id === productId
        );
        if (!inv) {
          inv = {
            id: generateLocalUuid(),
            establishment_id: establishmentId,
            product_id: productId,
            quantity: nextQty,
            min_quantity: limits.minQty,
            max_quantity: limits.maxQty,
            level: computeStockLevel(nextQty, limits.minQty, limits.maxQty),
            updated_at: ts
          };
          db.inventory_items.push(inv);
        } else {
          inv.quantity = nextQty;
          inv.min_quantity = limits.minQty;
          inv.max_quantity = limits.maxQty;
          inv.level = computeStockLevel(nextQty, limits.minQty, limits.maxQty);
          inv.updated_at = ts;
        }
        return inv;
      });
      return { data };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : "Erro ao registrar estoque do produto."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const { data, error } = await client
    .from("inventory_items")
    .upsert(
      {
        establishment_id: establishmentId,
        product_id: productId,
        quantity: nextQty,
        min_quantity: limits.minQty,
        max_quantity: limits.maxQty
      },
      { onConflict: "product_id" }
    )
    .select("*")
    .single();

  if (error) {
    return { data: null, error: formatSupabaseError(error) };
  }
  return { data };
}

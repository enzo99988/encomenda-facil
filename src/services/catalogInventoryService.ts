import type {
  InventoryAlertView,
  InventoryItemRecord,
  ProductRecord
} from "../types/database";
import { formatSupabaseError, requireSupabaseClient, type ServiceResult } from "./serviceUtils";

export type ProductWithInventory = {
  product: ProductRecord;
  inventory: InventoryItemRecord | null;
};

export async function listProductsWithInventory(
  establishmentId: string,
  role?: "owner" | "manager" | "staff" | null
): Promise<ServiceResult<ProductWithInventory[]>> {
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: [], error: clientError };
  }

  const productQuery =
    role === "staff"
      ? client
          .from("products")
          .select("id, establishment_id, name, category, unit, sale_price, active, created_at, updated_at")
          .eq("establishment_id", establishmentId)
          .order("name", { ascending: true })
      : client
          .from("products")
          .select("*")
          .eq("establishment_id", establishmentId)
          .order("name", { ascending: true });

  const [{ data: productRows, error: prodError }, { data: stockRows, error: stockError }] =
    await Promise.all([
      productQuery,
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
      cost_price: role === "staff" ? 0 : "cost_price" in row ? Number(row.cost_price) : 0
    },
    inventory: stockByProduct.get(row.id) ?? null
  }));

  return { data: combined };
}

export async function listInventoryAlerts(
  establishmentId: string
): Promise<ServiceResult<InventoryAlertView[]>> {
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
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const limits = normalizeStockLimits(payload.min_quantity, payload.max_quantity);
  if (limits.error) {
    return { data: null, error: limits.error };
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
    // Rollback produto se não foi possível criar o estoque inicial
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

/**
 * Atualiza exclusivamente `quantity`, permitindo uso por `staff` sem violar o trigger
 * `protect_inventory_limits()`. O campo `level` é recalculado automaticamente no PostgreSQL.
 */
export async function updateInventoryQuantity(
  establishmentId: string,
  inventoryItemId: string,
  quantity: number
): Promise<ServiceResult<InventoryItemRecord | null>> {
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const { data, error } = await client
    .from("inventory_items")
    .update({ quantity: Math.max(0, Number(quantity) || 0) })
    .eq("establishment_id", establishmentId)
    .eq("id", inventoryItemId)
    .select("*")
    .single();

  if (error) {
    return { data: null, error: formatSupabaseError(error) };
  }
  return { data };
}

/**
 * Atualização completa de estoque (quantidade + limites mínimo e máximo) para owner/manager.
 */
export async function updateInventoryLimits(
  establishmentId: string,
  inventoryItemId: string,
  payload: {
    quantity: number;
    min_quantity: number;
    max_quantity: number | null;
  }
): Promise<ServiceResult<InventoryItemRecord | null>> {
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const limits = normalizeStockLimits(payload.min_quantity, payload.max_quantity);
  if (limits.error) {
    return { data: null, error: limits.error };
  }

  const { data, error } = await client
    .from("inventory_items")
    .update({
      quantity: Math.max(0, Number(payload.quantity) || 0),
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
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const limits = normalizeStockLimits(payload.min_quantity, payload.max_quantity);
  if (limits.error) {
    return { data: null, error: limits.error };
  }

  const { data, error } = await client
    .from("inventory_items")
    .insert({
      establishment_id: establishmentId,
      product_id: productId,
      quantity: Math.max(0, Number(payload.quantity) || 0),
      min_quantity: limits.minQty,
      max_quantity: limits.maxQty
    })
    .select("*")
    .single();

  if (error) {
    return { data: null, error: formatSupabaseError(error) };
  }
  return { data };
}

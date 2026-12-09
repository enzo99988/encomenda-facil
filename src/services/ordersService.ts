import type {
  Database,
  DeliveryRecord,
  DeliveryStatus,
  OrderItemRecord,
  OrderRecord,
  OrderStatus,
  ProductionStage,
  ProductionTaskRecord
} from "../types/database";
import { isLocalDataMode } from "../lib/dataMode";
import {
  enqueueLocalRead,
  enqueueLocalWrite,
  generateLocalUuid,
  nowIso,
  recalculateCustomerStats,
  recalculateOrderTotals,
  roundMoney,
  type LocalDatabaseSnapshot
} from "../lib/local/localStore";
import { formatSupabaseError, requireSupabaseClient, type ServiceResult } from "./serviceUtils";

export type NewOrderItemInput = {
  product_id: string;
  product_name?: string | null;
  quantity: number;
  unit_price?: number;
  unit_cost?: number;
  notes?: string | null;
};

export function orderStatusToProductionStage(status: OrderStatus): ProductionStage {
  switch (status) {
    case "Confirmado":
      return "A preparar";
    case "Em produção":
      return "Em produção";
    case "Pronto":
      return "Prontos";
    case "Entregue":
      return "Concluído";
  }
}

export function productionStageToOrderStatus(stage: ProductionStage): OrderStatus {
  switch (stage) {
    case "A preparar":
      return "Confirmado";
    case "Em produção":
      return "Em produção";
    case "Prontos":
      return "Pronto";
    case "Concluído":
      return "Entregue";
  }
}

function nextCodeFromOrders(orders: OrderRecord[], establishmentId: string): string {
  let maxNum = 1000;
  for (const row of orders) {
    if (row.establishment_id !== establishmentId) continue;
    const match = /^EF-(\d+)$/i.exec(row.code.trim());
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) {
        maxNum = n;
      }
    }
  }
  return `EF-${maxNum + 1}`;
}

function syncLocalDeliveryStatusForOrder(
  db: LocalDatabaseSnapshot,
  establishmentId: string,
  orderId: string,
  orderStatus: OrderStatus
): void {
  const delivery = db.deliveries.find(
    d => d.establishment_id === establishmentId && d.order_id === orderId
  );
  if (!delivery) return;

  const ts = nowIso();
  if (orderStatus === "Entregue") {
    delivery.status = "Entregue";
    delivery.delivered_at = ts;
    delivery.updated_at = ts;
    return;
  }

  if (delivery.status === "Entregue") {
    delivery.status = "Agendada";
    delivery.delivered_at = null;
    delivery.updated_at = ts;
  }
}

export async function listOrders(establishmentId: string): Promise<ServiceResult<OrderRecord[]>> {
  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalRead(db =>
        db.orders
          .filter(o => o.establishment_id === establishmentId)
          .sort((a, b) =>
            `${a.delivery_date} ${a.delivery_time}`.localeCompare(
              `${b.delivery_date} ${b.delivery_time}`
            )
          )
      );
      return { data };
    } catch (err) {
      return {
        data: [],
        error: err instanceof Error ? err.message : "Erro ao listar pedidos locais."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: [], error: clientError };
  }

  const { data, error } = await client
    .from("orders")
    .select("*")
    .eq("establishment_id", establishmentId)
    .order("delivery_date", { ascending: true })
    .order("delivery_time", { ascending: true });

  if (error) {
    return { data: [], error: formatSupabaseError(error) };
  }
  return { data: data ?? [] };
}

export async function listOrderItems(
  establishmentId: string,
  orderId?: string
): Promise<ServiceResult<OrderItemRecord[]>> {
  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalRead(db =>
        db.order_items
          .filter(
            i => i.establishment_id === establishmentId && (!orderId || i.order_id === orderId)
          )
          .sort((a, b) => a.created_at.localeCompare(b.created_at))
      );
      return { data };
    } catch (err) {
      return {
        data: [],
        error: err instanceof Error ? err.message : "Erro ao listar itens dos pedidos."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: [], error: clientError };
  }

  let query = client
    .from("order_items")
    .select("*")
    .eq("establishment_id", establishmentId)
    .order("created_at", { ascending: true });

  if (orderId) {
    query = query.eq("order_id", orderId);
  }

  const { data, error } = await query;
  if (error) {
    return { data: [], error: formatSupabaseError(error) };
  }
  return { data: data ?? [] };
}

export async function generateNextOrderCode(establishmentId: string): Promise<string> {
  if (isLocalDataMode()) {
    return enqueueLocalRead(db => nextCodeFromOrders(db.orders, establishmentId));
  }

  const { client } = requireSupabaseClient();
  if (!client) {
    return `EF-${Date.now().toString().slice(-4)}`;
  }

  const { data } = await client
    .from("orders")
    .select("code")
    .eq("establishment_id", establishmentId);

  let maxNum = 1000;
  for (const row of data ?? []) {
    const match = /^EF-(\d+)$/i.exec(row.code.trim());
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) {
        maxNum = n;
      }
    }
  }
  return `EF-${maxNum + 1}`;
}

async function syncDeliveryStatusForOrder(
  client: NonNullable<ReturnType<typeof requireSupabaseClient>["client"]>,
  establishmentId: string,
  orderId: string,
  orderStatus: OrderStatus
): Promise<void> {
  if (orderStatus === "Entregue") {
    await client
      .from("deliveries")
      .update({
        status: "Entregue",
        delivered_at: new Date().toISOString()
      })
      .eq("establishment_id", establishmentId)
      .eq("order_id", orderId);
    return;
  }

  await client
    .from("deliveries")
    .update({
      status: "Agendada",
      delivered_at: null
    })
    .eq("establishment_id", establishmentId)
    .eq("order_id", orderId)
    .eq("status", "Entregue");
}

export async function createOrder(
  establishmentId: string,
  payload: {
    code?: string;
    customer_id?: string | null;
    customer_name: string;
    item_summary: string;
    delivery_date: string;
    delivery_time?: string;
    amount: number;
    total_cost?: number;
    notes?: string | null;
    address?: string | null;
    items?: NewOrderItemInput[];
  }
): Promise<ServiceResult<OrderRecord | null>> {
  const rawItems = payload.items ?? [];
  const hasItems = rawItems.length > 0;

  if (hasItems) {
    for (const item of rawItems) {
      const qty = Number(item.quantity);
      if (!item.product_id || !Number.isFinite(qty) || qty <= 0) {
        return {
          data: null,
          error: "Todos os itens do pedido precisam de um produto válido e quantidade maior que zero."
        };
      }
    }
  }

  const deliveryTime = payload.delivery_time?.trim() || "10:00";

  if (isLocalDataMode()) {
    try {
      const created = await enqueueLocalWrite(db => {
        const productById = new Map(
          db.products
            .filter(p => p.establishment_id === establishmentId)
            .map(p => [p.id, p])
        );

        if (hasItems) {
          if (productById.size === 0) {
            throw new Error(
              "Nenhum produto válido encontrado neste estabelecimento para vincular ao pedido."
            );
          }
          for (const item of rawItems) {
            const found = productById.get(item.product_id);
            if (!found) {
              throw new Error(
                "Um ou mais produtos selecionados não pertencem a este estabelecimento."
              );
            }
            if (!found.active) {
              throw new Error("Um dos produtos selecionados está inativo no catálogo.");
            }
          }
        }

        const ts = nowIso();
        const code = payload.code?.trim() || nextCodeFromOrders(db.orders, establishmentId);
        const orderId = generateLocalUuid();
        const initialAmount = hasItems ? 0 : roundMoney(Math.max(0, Number(payload.amount) || 0));
        const initialCost = hasItems ? 0 : roundMoney(Math.max(0, Number(payload.total_cost) || 0));

        const order: OrderRecord = {
          id: orderId,
          establishment_id: establishmentId,
          customer_id: payload.customer_id || null,
          code,
          customer_name: payload.customer_name.trim(),
          item_summary: payload.item_summary.trim(),
          delivery_date: payload.delivery_date,
          delivery_time: deliveryTime,
          amount: initialAmount,
          total_cost: initialCost,
          paid_amount: 0,
          pending_amount: initialAmount,
          payment_status: "Pendente",
          status: "Confirmado",
          notes: payload.notes?.trim() || null,
          created_at: ts,
          updated_at: ts
        };
        db.orders.push(order);

        if (hasItems) {
          for (const item of rawItems) {
            const prod = productById.get(item.product_id)!;
            const qty = Math.max(0.001, Number(item.quantity));
            const unitPrice = roundMoney(item.unit_price ?? prod.sale_price);
            const unitCost = roundMoney(item.unit_cost ?? prod.cost_price);
            db.order_items.push({
              id: generateLocalUuid(),
              establishment_id: establishmentId,
              order_id: orderId,
              product_id: prod.id,
              product_name: item.product_name ?? prod.name,
              quantity: qty,
              unit_price: unitPrice,
              unit_cost: unitCost,
              subtotal: roundMoney(qty * unitPrice),
              total_cost: roundMoney(qty * unitCost),
              notes: item.notes?.trim() || null,
              created_at: ts,
              updated_at: ts
            });
          }
        }

        db.production_tasks.push({
          id: generateLocalUuid(),
          establishment_id: establishmentId,
          order_id: orderId,
          stage: "A preparar",
          scheduled_date: order.delivery_date,
          scheduled_time: order.delivery_time,
          notes: order.notes,
          updated_at: ts
        });

        db.deliveries.push({
          id: generateLocalUuid(),
          establishment_id: establishmentId,
          order_id: orderId,
          scheduled_date: order.delivery_date,
          scheduled_time: order.delivery_time,
          address: payload.address?.trim() || null,
          status: "Agendada",
          dispatched_at: null,
          delivered_at: null,
          updated_at: ts
        });

        recalculateOrderTotals(db, orderId);
        recalculateCustomerStats(db, establishmentId);
        return order;
      });
      return { data: created };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : "Erro ao criar pedido local."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  if (hasItems) {
    const { data: catalogProducts, error: productsError } = await client
      .from("products")
      .select("id, active")
      .eq("establishment_id", establishmentId);

    if (productsError) {
      return { data: null, error: formatSupabaseError(productsError) };
    }

    if (Array.isArray(catalogProducts) && catalogProducts.length > 0) {
      const validProducts = new Map(catalogProducts.map(p => [p.id, p]));
      for (const item of rawItems) {
        const found = validProducts.get(item.product_id);
        if (!found) {
          return {
            data: null,
            error: "Um ou mais produtos selecionados não pertencem a este estabelecimento."
          };
        }
        if (!found.active) {
          return {
            data: null,
            error: "Um dos produtos selecionados está inativo no catálogo."
          };
        }
      }
    } else if (Array.isArray(catalogProducts) && catalogProducts.length === 0) {
      return {
        data: null,
        error: "Nenhum produto válido encontrado neste estabelecimento para vincular ao pedido."
      };
    }
  }

  const code = payload.code?.trim() || (await generateNextOrderCode(establishmentId));

  const insertBody = {
    establishment_id: establishmentId,
    customer_id: payload.customer_id || null,
    code,
    customer_name: payload.customer_name.trim(),
    item_summary: payload.item_summary.trim(),
    delivery_date: payload.delivery_date,
    delivery_time: deliveryTime,
    amount: hasItems ? 0 : Math.max(0, Number(payload.amount) || 0),
    total_cost: hasItems ? 0 : Math.max(0, Number(payload.total_cost) || 0),
    status: "Confirmado" as OrderStatus,
    notes: payload.notes?.trim() || null
  };

  const { data: createdOrder, error: orderError } = await client
    .from("orders")
    .insert(insertBody)
    .select("*")
    .single();

  if (orderError || !createdOrder) {
    return { data: null, error: formatSupabaseError(orderError) };
  }

  if (hasItems) {
    const itemsToInsert = rawItems.map(item => ({
      establishment_id: establishmentId,
      order_id: createdOrder.id,
      product_id: item.product_id,
      product_name: item.product_name ?? undefined,
      quantity: Math.max(0.001, Number(item.quantity)),
      unit_price: item.unit_price,
      unit_cost: item.unit_cost,
      notes: item.notes?.trim() || null
    }));

    const { error: itemsError } = await client.from("order_items").insert(itemsToInsert);
    if (itemsError) {
      const { error: rollbackError } = await client
        .from("orders")
        .delete()
        .eq("establishment_id", establishmentId)
        .eq("id", createdOrder.id);

      if (rollbackError) {
        return {
          data: null,
          error: `Erro ao incluir itens (${formatSupabaseError(itemsError)}) e ao desfazer o pedido ${createdOrder.code}.`
        };
      }
      return { data: null, error: formatSupabaseError(itemsError) };
    }
  }

  const [prodTaskRes, deliveryTaskRes] = await Promise.all([
    client.from("production_tasks").upsert(
      {
        establishment_id: establishmentId,
        order_id: createdOrder.id,
        stage: "A preparar",
        scheduled_date: createdOrder.delivery_date,
        scheduled_time: createdOrder.delivery_time,
        notes: createdOrder.notes
      },
      { onConflict: "order_id" }
    ),
    client.from("deliveries").upsert(
      {
        establishment_id: establishmentId,
        order_id: createdOrder.id,
        scheduled_date: createdOrder.delivery_date,
        scheduled_time: createdOrder.delivery_time,
        address: payload.address?.trim() || null,
        status: "Agendada",
        dispatched_at: null,
        delivered_at: null
      },
      { onConflict: "order_id" }
    )
  ]);

  if (prodTaskRes.error || deliveryTaskRes.error) {
    return {
      data: createdOrder,
      error: formatSupabaseError(prodTaskRes.error ?? deliveryTaskRes.error)
    };
  }

  const { data: refreshed } = await client
    .from("orders")
    .select("*")
    .eq("establishment_id", establishmentId)
    .eq("id", createdOrder.id)
    .maybeSingle();

  return { data: refreshed ?? createdOrder };
}

export async function updateOrder(
  establishmentId: string,
  orderId: string,
  payload: {
    customer_id?: string | null;
    customer_name?: string;
    item_summary?: string;
    delivery_date?: string;
    delivery_time?: string;
    amount?: number;
    total_cost?: number;
    notes?: string | null;
  }
): Promise<ServiceResult<OrderRecord | null>> {
  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalWrite(db => {
        const order = db.orders.find(
          o => o.establishment_id === establishmentId && o.id === orderId
        );
        if (!order) {
          throw new Error("Pedido não encontrado neste estabelecimento.");
        }

        if (payload.customer_id !== undefined) order.customer_id = payload.customer_id || null;
        if (payload.customer_name !== undefined) order.customer_name = payload.customer_name.trim();
        if (payload.item_summary !== undefined) order.item_summary = payload.item_summary.trim();
        if (payload.delivery_date !== undefined) order.delivery_date = payload.delivery_date;
        if (payload.delivery_time !== undefined) order.delivery_time = payload.delivery_time;
        if (payload.notes !== undefined) order.notes = payload.notes?.trim() || null;
        if (payload.amount !== undefined) order.amount = Math.max(0, Number(payload.amount) || 0);
        if (payload.total_cost !== undefined) {
          order.total_cost = Math.max(0, Number(payload.total_cost) || 0);
        }

        const ts = nowIso();
        if (payload.delivery_date !== undefined || payload.delivery_time !== undefined) {
          const prodTask = db.production_tasks.find(
            t => t.establishment_id === establishmentId && t.order_id === orderId
          );
          if (prodTask) {
            if (payload.delivery_date !== undefined) prodTask.scheduled_date = payload.delivery_date;
            if (payload.delivery_time !== undefined) prodTask.scheduled_time = payload.delivery_time;
            prodTask.updated_at = ts;
          }
          const delivery = db.deliveries.find(
            d => d.establishment_id === establishmentId && d.order_id === orderId
          );
          if (delivery) {
            if (payload.delivery_date !== undefined) delivery.scheduled_date = payload.delivery_date;
            if (payload.delivery_time !== undefined) delivery.scheduled_time = payload.delivery_time;
            delivery.updated_at = ts;
          }
        }

        recalculateOrderTotals(db, orderId);
        recalculateCustomerStats(db, establishmentId);
        return order;
      });
      return { data };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : "Erro ao atualizar pedido."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const updateBody: Database["public"]["Tables"]["orders"]["Update"] = {};
  if (payload.customer_id !== undefined) updateBody.customer_id = payload.customer_id || null;
  if (payload.customer_name !== undefined) updateBody.customer_name = payload.customer_name.trim();
  if (payload.item_summary !== undefined) updateBody.item_summary = payload.item_summary.trim();
  if (payload.delivery_date !== undefined) updateBody.delivery_date = payload.delivery_date;
  if (payload.delivery_time !== undefined) updateBody.delivery_time = payload.delivery_time;
  if (payload.notes !== undefined) updateBody.notes = payload.notes?.trim() || null;
  if (payload.amount !== undefined) updateBody.amount = Math.max(0, Number(payload.amount) || 0);
  if (payload.total_cost !== undefined) updateBody.total_cost = Math.max(0, Number(payload.total_cost) || 0);

  const { data, error } = await client
    .from("orders")
    .update(updateBody)
    .eq("establishment_id", establishmentId)
    .eq("id", orderId)
    .select("*")
    .single();

  if (error) {
    return { data: null, error: formatSupabaseError(error) };
  }

  if (payload.delivery_date !== undefined || payload.delivery_time !== undefined) {
    const syncSchedule: { scheduled_date?: string; scheduled_time?: string } = {};
    if (payload.delivery_date !== undefined) syncSchedule.scheduled_date = payload.delivery_date;
    if (payload.delivery_time !== undefined) syncSchedule.scheduled_time = payload.delivery_time;

    await Promise.all([
      client
        .from("production_tasks")
        .update(syncSchedule)
        .eq("establishment_id", establishmentId)
        .eq("order_id", orderId),
      client
        .from("deliveries")
        .update(syncSchedule)
        .eq("establishment_id", establishmentId)
        .eq("order_id", orderId)
    ]);
  }

  return { data };
}

export async function updateOrderStatus(
  establishmentId: string,
  orderId: string,
  status: OrderStatus
): Promise<ServiceResult<OrderRecord | null>> {
  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalWrite(db => {
        const order = db.orders.find(
          o => o.establishment_id === establishmentId && o.id === orderId
        );
        if (!order) {
          throw new Error("Pedido não encontrado neste estabelecimento.");
        }
        const ts = nowIso();
        order.status = status;
        order.updated_at = ts;

        const nextStage = orderStatusToProductionStage(status);
        const task = db.production_tasks.find(
          t => t.establishment_id === establishmentId && t.order_id === orderId
        );
        if (task) {
          task.stage = nextStage;
          task.updated_at = ts;
        }
        syncLocalDeliveryStatusForOrder(db, establishmentId, orderId, status);
        return order;
      });
      return { data };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : "Erro ao atualizar status do pedido."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const { data, error } = await client
    .from("orders")
    .update({ status })
    .eq("establishment_id", establishmentId)
    .eq("id", orderId)
    .select("*")
    .single();

  if (error) {
    return { data: null, error: formatSupabaseError(error) };
  }

  const nextStage = orderStatusToProductionStage(status);
  await Promise.all([
    client
      .from("production_tasks")
      .update({ stage: nextStage })
      .eq("establishment_id", establishmentId)
      .eq("order_id", orderId),
    syncDeliveryStatusForOrder(client, establishmentId, orderId, status)
  ]);

  return { data };
}

export async function deleteOrder(
  establishmentId: string,
  orderId: string
): Promise<ServiceResult<boolean>> {
  if (isLocalDataMode()) {
    try {
      await enqueueLocalWrite(db => {
        const hasPayments = db.payments.some(
          p => p.establishment_id === establishmentId && p.order_id === orderId
        );
        if (hasPayments) {
          throw new Error(
            "Este pedido possui pagamentos registrados no histórico e não pode ser excluído."
          );
        }
        const idx = db.orders.findIndex(
          o => o.establishment_id === establishmentId && o.id === orderId
        );
        if (idx < 0) {
          throw new Error("Pedido não encontrado neste estabelecimento.");
        }
        db.orders.splice(idx, 1);
        db.order_items = db.order_items.filter(
          i => !(i.establishment_id === establishmentId && i.order_id === orderId)
        );
        db.production_tasks = db.production_tasks.filter(
          t => !(t.establishment_id === establishmentId && t.order_id === orderId)
        );
        db.deliveries = db.deliveries.filter(
          d => !(d.establishment_id === establishmentId && d.order_id === orderId)
        );
        recalculateCustomerStats(db, establishmentId);
      });
      return { data: true };
    } catch (err) {
      return {
        data: false,
        error: err instanceof Error ? err.message : "Erro ao excluir pedido."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: false, error: clientError };
  }

  const { count, error: countError } = await client
    .from("payments")
    .select("id", { count: "exact", head: true })
    .eq("establishment_id", establishmentId)
    .eq("order_id", orderId);

  if (!countError && (count ?? 0) > 0) {
    return {
      data: false,
      error: "Este pedido possui pagamentos registrados no histórico e não pode ser excluído."
    };
  }

  const { error } = await client
    .from("orders")
    .delete()
    .eq("establishment_id", establishmentId)
    .eq("id", orderId);

  if (error) {
    if (error.code === "23503" || error.message?.includes("fk_payments_order_same_establishment")) {
      return {
        data: false,
        error: "Este pedido possui pagamentos registrados no histórico e não pode ser excluído."
      };
    }
    return { data: false, error: formatSupabaseError(error) };
  }
  return { data: true };
}

export async function addOrderItem(
  establishmentId: string,
  orderId: string,
  item: NewOrderItemInput
): Promise<ServiceResult<OrderItemRecord | null>> {
  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalWrite(db => {
        const order = db.orders.find(
          o => o.establishment_id === establishmentId && o.id === orderId
        );
        if (!order) {
          throw new Error("Pedido não encontrado neste estabelecimento.");
        }
        const product = db.products.find(
          p => p.establishment_id === establishmentId && p.id === item.product_id
        );
        if (!product) {
          throw new Error("Produto não encontrado neste estabelecimento.");
        }
        const ts = nowIso();
        const qty = Math.max(0.001, Number(item.quantity) || 1);
        const unitPrice = roundMoney(item.unit_price ?? product.sale_price);
        const unitCost = roundMoney(item.unit_cost ?? product.cost_price);

        const created: OrderItemRecord = {
          id: generateLocalUuid(),
          establishment_id: establishmentId,
          order_id: orderId,
          product_id: product.id,
          product_name: item.product_name ?? product.name,
          quantity: qty,
          unit_price: unitPrice,
          unit_cost: unitCost,
          subtotal: roundMoney(qty * unitPrice),
          total_cost: roundMoney(qty * unitCost),
          notes: item.notes?.trim() || null,
          created_at: ts,
          updated_at: ts
        };
        db.order_items.push(created);
        recalculateOrderTotals(db, orderId);
        recalculateCustomerStats(db, establishmentId);
        return created;
      });
      return { data };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : "Erro ao incluir item no pedido."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const { data, error } = await client
    .from("order_items")
    .insert({
      establishment_id: establishmentId,
      order_id: orderId,
      product_id: item.product_id,
      product_name: item.product_name ?? undefined,
      quantity: Math.max(0.001, Number(item.quantity) || 1),
      unit_price: item.unit_price,
      unit_cost: item.unit_cost,
      notes: item.notes?.trim() || null
    })
    .select("*")
    .single();

  if (error) {
    return { data: null, error: formatSupabaseError(error) };
  }
  return { data };
}

export async function updateOrderItem(
  establishmentId: string,
  itemId: string,
  payload: {
    quantity: number;
    unit_price?: number;
    unit_cost?: number;
    notes?: string | null;
  }
): Promise<ServiceResult<OrderItemRecord | null>> {
  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalWrite(db => {
        const item = db.order_items.find(
          i => i.establishment_id === establishmentId && i.id === itemId
        );
        if (!item) {
          throw new Error("Item do pedido não encontrado.");
        }
        item.quantity = Math.max(0.001, Number(payload.quantity) || 1);
        if (payload.unit_price !== undefined) {
          item.unit_price = roundMoney(Math.max(0, Number(payload.unit_price) || 0));
        }
        if (payload.unit_cost !== undefined) {
          item.unit_cost = roundMoney(Math.max(0, Number(payload.unit_cost) || 0));
        }
        item.notes = payload.notes?.trim() || null;
        item.subtotal = roundMoney(item.quantity * item.unit_price);
        item.total_cost = roundMoney(item.quantity * item.unit_cost);
        item.updated_at = nowIso();

        recalculateOrderTotals(db, item.order_id);
        recalculateCustomerStats(db, establishmentId);
        return item;
      });
      return { data };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : "Erro ao atualizar item do pedido."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const updateBody: Database["public"]["Tables"]["order_items"]["Update"] = {
    quantity: Math.max(0.001, Number(payload.quantity) || 1),
    notes: payload.notes?.trim() || null
  };

  if (payload.unit_price !== undefined) updateBody.unit_price = Math.max(0, Number(payload.unit_price) || 0);
  if (payload.unit_cost !== undefined) updateBody.unit_cost = Math.max(0, Number(payload.unit_cost) || 0);

  const { data, error } = await client
    .from("order_items")
    .update(updateBody)
    .eq("establishment_id", establishmentId)
    .eq("id", itemId)
    .select("*")
    .single();

  if (error) {
    return { data: null, error: formatSupabaseError(error) };
  }
  return { data };
}

export async function deleteOrderItem(
  establishmentId: string,
  itemId: string
): Promise<ServiceResult<boolean>> {
  if (isLocalDataMode()) {
    try {
      await enqueueLocalWrite(db => {
        const idx = db.order_items.findIndex(
          i => i.establishment_id === establishmentId && i.id === itemId
        );
        if (idx < 0) {
          throw new Error("Item do pedido não encontrado.");
        }
        const orderId = db.order_items[idx].order_id;
        db.order_items.splice(idx, 1);

        const remaining = db.order_items.filter(i => i.order_id === orderId);
        if (remaining.length === 0) {
          const order = db.orders.find(o => o.id === orderId);
          if (order) {
            order.amount = 0;
            order.total_cost = 0;
          }
        }
        recalculateOrderTotals(db, orderId);
        recalculateCustomerStats(db, establishmentId);
      });
      return { data: true };
    } catch (err) {
      return {
        data: false,
        error: err instanceof Error ? err.message : "Erro ao remover item do pedido."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: false, error: clientError };
  }

  const { error } = await client
    .from("order_items")
    .delete()
    .eq("establishment_id", establishmentId)
    .eq("id", itemId);

  if (error) {
    return { data: false, error: formatSupabaseError(error) };
  }
  return { data: true };
}

export async function listProductionTasks(
  establishmentId: string
): Promise<ServiceResult<ProductionTaskRecord[]>> {
  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalRead(db =>
        db.production_tasks
          .filter(t => t.establishment_id === establishmentId)
          .sort((a, b) =>
            `${a.scheduled_date} ${a.scheduled_time}`.localeCompare(
              `${b.scheduled_date} ${b.scheduled_time}`
            )
          )
      );
      return { data };
    } catch (err) {
      return {
        data: [],
        error: err instanceof Error ? err.message : "Erro ao listar fila de produção."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: [], error: clientError };
  }

  const { data, error } = await client
    .from("production_tasks")
    .select("*")
    .eq("establishment_id", establishmentId)
    .order("scheduled_date", { ascending: true })
    .order("scheduled_time", { ascending: true });

  if (error) {
    return { data: [], error: formatSupabaseError(error) };
  }
  return { data: data ?? [] };
}

export async function upsertProductionTaskForOrder(
  establishmentId: string,
  order: Pick<OrderRecord, "id" | "delivery_date" | "delivery_time" | "status" | "notes">
): Promise<ServiceResult<ProductionTaskRecord | null>> {
  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalWrite(db => {
        const ts = nowIso();
        let task = db.production_tasks.find(
          t => t.establishment_id === establishmentId && t.order_id === order.id
        );
        const stage = orderStatusToProductionStage(order.status);
        if (!task) {
          task = {
            id: generateLocalUuid(),
            establishment_id: establishmentId,
            order_id: order.id,
            stage,
            scheduled_date: order.delivery_date,
            scheduled_time: order.delivery_time,
            notes: order.notes,
            updated_at: ts
          };
          db.production_tasks.push(task);
        } else {
          task.stage = stage;
          task.scheduled_date = order.delivery_date;
          task.scheduled_time = order.delivery_time;
          task.notes = order.notes;
          task.updated_at = ts;
        }
        return task;
      });
      return { data };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : "Erro ao salvar tarefa de produção."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const { data, error } = await client
    .from("production_tasks")
    .upsert(
      {
        establishment_id: establishmentId,
        order_id: order.id,
        stage: orderStatusToProductionStage(order.status),
        scheduled_date: order.delivery_date,
        scheduled_time: order.delivery_time,
        notes: order.notes
      },
      { onConflict: "order_id" }
    )
    .select("*")
    .single();

  if (error) {
    return { data: null, error: formatSupabaseError(error) };
  }
  return { data };
}

export async function updateProductionStage(
  establishmentId: string,
  taskId: string,
  stage: ProductionStage
): Promise<ServiceResult<ProductionTaskRecord | null>> {
  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalWrite(db => {
        const task = db.production_tasks.find(
          t => t.establishment_id === establishmentId && t.id === taskId
        );
        if (!task) {
          throw new Error("Tarefa de produção não encontrada.");
        }
        const ts = nowIso();
        task.stage = stage;
        task.updated_at = ts;

        const nextOrderStatus = productionStageToOrderStatus(stage);
        const order = db.orders.find(
          o => o.establishment_id === establishmentId && o.id === task.order_id
        );
        if (order) {
          order.status = nextOrderStatus;
          order.updated_at = ts;
        }
        syncLocalDeliveryStatusForOrder(db, establishmentId, task.order_id, nextOrderStatus);
        return task;
      });
      return { data };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : "Erro ao atualizar etapa de produção."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const { data, error } = await client
    .from("production_tasks")
    .update({ stage })
    .eq("establishment_id", establishmentId)
    .eq("id", taskId)
    .select("*")
    .single();

  if (error || !data) {
    return { data: null, error: formatSupabaseError(error) };
  }

  const nextOrderStatus = productionStageToOrderStatus(stage);
  await Promise.all([
    client
      .from("orders")
      .update({ status: nextOrderStatus })
      .eq("establishment_id", establishmentId)
      .eq("id", data.order_id),
    syncDeliveryStatusForOrder(client, establishmentId, data.order_id, nextOrderStatus)
  ]);

  return { data };
}

export async function listDeliveries(establishmentId: string): Promise<ServiceResult<DeliveryRecord[]>> {
  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalRead(db =>
        db.deliveries
          .filter(d => d.establishment_id === establishmentId)
          .sort((a, b) =>
            `${a.scheduled_date} ${a.scheduled_time}`.localeCompare(
              `${b.scheduled_date} ${b.scheduled_time}`
            )
          )
      );
      return { data };
    } catch (err) {
      return {
        data: [],
        error: err instanceof Error ? err.message : "Erro ao listar entregas."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: [], error: clientError };
  }

  const { data, error } = await client
    .from("deliveries")
    .select("*")
    .eq("establishment_id", establishmentId)
    .order("scheduled_date", { ascending: true })
    .order("scheduled_time", { ascending: true });

  if (error) {
    return { data: [], error: formatSupabaseError(error) };
  }
  return { data: data ?? [] };
}

export async function upsertDeliveryForOrder(
  establishmentId: string,
  payload: {
    order_id: string;
    scheduled_date: string;
    scheduled_time: string;
    address?: string | null;
    status?: DeliveryStatus;
  }
): Promise<ServiceResult<DeliveryRecord | null>> {
  const status: DeliveryStatus = payload.status ?? "Agendada";
  const now = nowIso();

  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalWrite(db => {
        let delivery = db.deliveries.find(
          d => d.establishment_id === establishmentId && d.order_id === payload.order_id
        );
        if (!delivery) {
          delivery = {
            id: generateLocalUuid(),
            establishment_id: establishmentId,
            order_id: payload.order_id,
            scheduled_date: payload.scheduled_date,
            scheduled_time: payload.scheduled_time || "10:00",
            address: payload.address?.trim() || null,
            status,
            dispatched_at: status === "Em rota" ? now : null,
            delivered_at: status === "Entregue" ? now : null,
            updated_at: now
          };
          db.deliveries.push(delivery);
        } else {
          delivery.scheduled_date = payload.scheduled_date;
          delivery.scheduled_time = payload.scheduled_time || "10:00";
          delivery.address = payload.address?.trim() || null;
          delivery.status = status;
          delivery.dispatched_at = status === "Em rota" ? now : delivery.dispatched_at;
          delivery.delivered_at = status === "Entregue" ? now : null;
          delivery.updated_at = now;
        }

        if (status === "Entregue") {
          const order = db.orders.find(
            o => o.establishment_id === establishmentId && o.id === delivery!.order_id
          );
          if (order) {
            order.status = "Entregue";
            order.updated_at = now;
          }
          const task = db.production_tasks.find(
            t => t.establishment_id === establishmentId && t.order_id === delivery!.order_id
          );
          if (task) {
            task.stage = "Concluído";
            task.updated_at = now;
          }
        }
        return delivery;
      });
      return { data };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : "Erro ao salvar entrega."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const { data, error } = await client
    .from("deliveries")
    .upsert(
      {
        establishment_id: establishmentId,
        order_id: payload.order_id,
        scheduled_date: payload.scheduled_date,
        scheduled_time: payload.scheduled_time || "10:00",
        address: payload.address?.trim() || null,
        status,
        dispatched_at: status === "Em rota" ? now : null,
        delivered_at: status === "Entregue" ? now : null
      },
      { onConflict: "order_id" }
    )
    .select("*")
    .single();

  if (error || !data) {
    return { data: null, error: formatSupabaseError(error) };
  }

  if (status === "Entregue") {
    await Promise.all([
      client
        .from("orders")
        .update({ status: "Entregue" })
        .eq("establishment_id", establishmentId)
        .eq("id", data.order_id),
      client
        .from("production_tasks")
        .update({ stage: "Concluído" })
        .eq("establishment_id", establishmentId)
        .eq("order_id", data.order_id)
    ]);
  }

  return { data };
}

export async function updateDelivery(
  establishmentId: string,
  deliveryId: string,
  payload: {
    status?: DeliveryStatus;
    address?: string | null;
    scheduled_date?: string;
    scheduled_time?: string;
  }
): Promise<ServiceResult<DeliveryRecord | null>> {
  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalWrite(db => {
        const delivery = db.deliveries.find(
          d => d.establishment_id === establishmentId && d.id === deliveryId
        );
        if (!delivery) {
          throw new Error("Entrega não encontrada.");
        }
        const ts = nowIso();
        if (payload.address !== undefined) delivery.address = payload.address?.trim() || null;
        if (payload.scheduled_date !== undefined) delivery.scheduled_date = payload.scheduled_date;
        if (payload.scheduled_time !== undefined) delivery.scheduled_time = payload.scheduled_time;
        if (payload.status !== undefined) {
          delivery.status = payload.status;
          if (payload.status === "Em rota") {
            delivery.dispatched_at = ts;
            delivery.delivered_at = null;
          } else if (payload.status === "Entregue") {
            delivery.delivered_at = ts;
          } else if (payload.status === "Agendada" || payload.status === "Cancelada") {
            delivery.delivered_at = null;
          }
        }
        delivery.updated_at = ts;

        if (payload.status === "Entregue") {
          const order = db.orders.find(
            o => o.establishment_id === establishmentId && o.id === delivery.order_id
          );
          if (order) {
            order.status = "Entregue";
            order.updated_at = ts;
          }
          const task = db.production_tasks.find(
            t => t.establishment_id === establishmentId && t.order_id === delivery.order_id
          );
          if (task) {
            task.stage = "Concluído";
            task.updated_at = ts;
          }
        } else if (payload.status === "Agendada" || payload.status === "Em rota") {
          const order = db.orders.find(
            o =>
              o.establishment_id === establishmentId &&
              o.id === delivery.order_id &&
              o.status === "Entregue"
          );
          if (order) {
            order.status = "Pronto";
            order.updated_at = ts;
          }
          const task = db.production_tasks.find(
            t =>
              t.establishment_id === establishmentId &&
              t.order_id === delivery.order_id &&
              t.stage === "Concluído"
          );
          if (task) {
            task.stage = "Prontos";
            task.updated_at = ts;
          }
        }

        return delivery;
      });
      return { data };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : "Erro ao atualizar entrega."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const updateBody: Database["public"]["Tables"]["deliveries"]["Update"] = {};
  if (payload.address !== undefined) updateBody.address = payload.address?.trim() || null;
  if (payload.scheduled_date !== undefined) updateBody.scheduled_date = payload.scheduled_date;
  if (payload.scheduled_time !== undefined) updateBody.scheduled_time = payload.scheduled_time;
  if (payload.status !== undefined) {
    updateBody.status = payload.status;
    if (payload.status === "Em rota") {
      updateBody.dispatched_at = new Date().toISOString();
      updateBody.delivered_at = null;
    } else if (payload.status === "Entregue") {
      updateBody.delivered_at = new Date().toISOString();
    } else if (payload.status === "Agendada" || payload.status === "Cancelada") {
      updateBody.delivered_at = null;
    }
  }

  const { data, error } = await client
    .from("deliveries")
    .update(updateBody)
    .eq("establishment_id", establishmentId)
    .eq("id", deliveryId)
    .select("*")
    .single();

  if (error || !data) {
    return { data: null, error: formatSupabaseError(error) };
  }

  if (payload.status === "Entregue") {
    await Promise.all([
      client
        .from("orders")
        .update({ status: "Entregue" })
        .eq("establishment_id", establishmentId)
        .eq("id", data.order_id),
      client
        .from("production_tasks")
        .update({ stage: "Concluído" })
        .eq("establishment_id", establishmentId)
        .eq("order_id", data.order_id)
    ]);
  } else if (payload.status === "Agendada" || payload.status === "Em rota") {
    await Promise.all([
      client
        .from("orders")
        .update({ status: "Pronto" })
        .eq("establishment_id", establishmentId)
        .eq("id", data.order_id)
        .eq("status", "Entregue"),
      client
        .from("production_tasks")
        .update({ stage: "Prontos" })
        .eq("establishment_id", establishmentId)
        .eq("order_id", data.order_id)
        .eq("stage", "Concluído")
    ]);
  }

  return { data };
}

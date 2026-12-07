import type {
  Database,
  DeliveryRecord,
  DeliveryStatus,
  EstablishmentRole,
  OrderItemRecord,
  OrderRecord,
  OrderStatus,
  ProductionStage,
  ProductionTaskRecord
} from "../types/database";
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

export async function listOrders(establishmentId: string): Promise<ServiceResult<OrderRecord[]>> {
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

  // Se o pedido voltar de "Entregue" para um estágio anterior, reabre a entrega se ela estava marcada como Entregue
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
  },
  role?: EstablishmentRole | null
): Promise<ServiceResult<OrderRecord | null>> {
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const rawItems = payload.items ?? [];
  const hasItems = rawItems.length > 0;

  // Pré-validação antes de criar o registro em `orders`, evitando pedidos órfãos para qualquer perfil (especialmente staff)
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

    const { data: catalogProducts, error: productsError } = await client
      .from("products")
      .select("id, active")
      .eq("establishment_id", establishmentId);

    if (productsError) {
      return { data: null, error: formatSupabaseError(productsError) };
    }

    // Se a consulta de catálogo retornou linhas, valida se todos os product_id pertencem ao estabelecimento e estão ativos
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
  const deliveryTime = payload.delivery_time?.trim() || "10:00";

  const insertBody = {
    establishment_id: establishmentId,
    customer_id: payload.customer_id || null,
    code,
    customer_name: payload.customer_name.trim(),
    item_summary: payload.item_summary.trim(),
    delivery_date: payload.delivery_date,
    delivery_time: deliveryTime,
    amount: hasItems ? 0 : Math.max(0, Number(payload.amount) || 0),
    total_cost: role === "staff" || hasItems ? 0 : Math.max(0, Number(payload.total_cost) || 0),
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
      product_name: role === "staff" ? undefined : item.product_name ?? undefined,
      quantity: Math.max(0.001, Number(item.quantity)),
      unit_price: role === "staff" ? undefined : item.unit_price,
      unit_cost: role === "staff" ? undefined : item.unit_cost,
      notes: item.notes?.trim() || null
    }));

    const { error: itemsError } = await client.from("order_items").insert(itemsToInsert);
    if (itemsError) {
      if (role !== "staff") {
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

      // Staff não tem permissão RLS de DELETE em orders: sinaliza explicitamente sem criar produção/entrega órfã
      await client
        .from("orders")
        .update({
          notes: `[Itens não gravados - revisar] ${payload.notes?.trim() ?? ""}`.trim()
        })
        .eq("establishment_id", establishmentId)
        .eq("id", createdOrder.id);

      return {
        data: null,
        error: `Falha ao incluir os itens no pedido (${formatSupabaseError(itemsError)}). Como o perfil Equipe não pode excluir pedidos, peça a um gerente ou proprietário para revisar ou remover o pedido ${createdOrder.code}.`
      };
    }
  }

  // Cria tarefas vinculadas de produção e entrega para manter todas as visões sincronizadas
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

  // Recarrega o pedido para refletir totais recalculados pelos triggers de order_items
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
  },
  role?: EstablishmentRole | null
): Promise<ServiceResult<OrderRecord | null>> {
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

  if (role !== "staff") {
    if (payload.amount !== undefined) updateBody.amount = Math.max(0, Number(payload.amount) || 0);
    if (payload.total_cost !== undefined) updateBody.total_cost = Math.max(0, Number(payload.total_cost) || 0);
  }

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
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: false, error: clientError };
  }

  // Preserva histórico de pagamentos: nunca remove pagamentos automaticamente para permitir exclusão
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
  item: NewOrderItemInput,
  role?: EstablishmentRole | null
): Promise<ServiceResult<OrderItemRecord | null>> {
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
      product_name: role === "staff" ? undefined : item.product_name ?? undefined,
      quantity: Math.max(0.001, Number(item.quantity) || 1),
      unit_price: role === "staff" ? undefined : item.unit_price,
      unit_cost: role === "staff" ? undefined : item.unit_cost,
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
  },
  role?: EstablishmentRole | null
): Promise<ServiceResult<OrderItemRecord | null>> {
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const updateBody: Database["public"]["Tables"]["order_items"]["Update"] = {
    quantity: Math.max(0.001, Number(payload.quantity) || 1),
    notes: payload.notes?.trim() || null
  };

  if (role !== "staff") {
    if (payload.unit_price !== undefined) updateBody.unit_price = Math.max(0, Number(payload.unit_price) || 0);
    if (payload.unit_cost !== undefined) updateBody.unit_cost = Math.max(0, Number(payload.unit_cost) || 0);
  }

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
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const status: DeliveryStatus = payload.status ?? "Agendada";
  const nowIso = new Date().toISOString();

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
        dispatched_at: status === "Em rota" ? nowIso : null,
        delivered_at: status === "Entregue" ? nowIso : null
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
    // Se a entrega foi reaberta a partir de "Entregue", volta pedido e produção para "Pronto" / "Prontos"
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

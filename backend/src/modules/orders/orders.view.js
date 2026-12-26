// Turns order rows into the API shape, with their items and chosen options.
export async function view(conn, orders) {
  if (orders.length === 0) return [];
  const ids = orders.map((o) => o.id);
  const items = await conn('order_items').whereIn('order_id', ids).orderBy('id');
  const options = items.length
    ? await conn('order_item_options').whereIn('order_item_id', items.map((i) => i.id)).orderBy('id')
    : [];
  const proposals = await conn('order_time_proposals').whereIn('order_id', ids).where({ status: 'open' });
  const points = await conn('service_points').whereIn('id', orders.map((o) => o.service_point_id).filter(Boolean)).select('id', 'label');
  const guests = await conn('guest_profiles').whereIn('user_id', orders.map((o) => o.user_id)).pluck('user_id');
  return orders.map((o) => ({
    id: o.id,
    orderNumber: o.order_number,
    status: o.status,
    paymentStatus: o.payment_status,
    orderType: o.order_type,
    customerName: o.customer_name,
    // Where staff bring the order, when it came from a QR code.
    tableLabel: points.find((p) => p.id === o.service_point_id)?.label ?? null,
    isGuest: guests.includes(o.user_id),
    scheduledFor: o.scheduled_for ? o.scheduled_for.toISOString() : null,
    requiresReview: o.scheduled_for !== null,
    // The alternative time waiting for the customer's answer, if any.
    timeProposal: (() => {
      const p = proposals.find((x) => x.order_id === o.id);
      return p ? { id: p.id, proposedFor: p.proposed_for.toISOString(), note: p.note } : null;
    })(),
    items: items.filter((i) => i.order_id === o.id).map((i) => ({
      productId: i.product_id,
      name: i.product_name,
      quantity: i.quantity,
      unitPriceCentavos: i.unit_price_centavos,
      lineTotalCentavos: i.line_total_centavos,
      note: i.note,
      options: options.filter((x) => x.order_item_id === i.id).map((x) => ({
        groupName: x.group_name, choiceName: x.choice_name, priceDeltaCentavos: x.price_delta_centavos,
      })),
    })),
    subtotalCentavos: o.subtotal_centavos,
    discountCentavos: o.discount_centavos,
    promotion: o.promotion_id ? { id: o.promotion_id, title: o.promotion_title } : null,
    totalCentavos: o.total_centavos,
    createdAt: o.created_at.toISOString(),
  }));
}

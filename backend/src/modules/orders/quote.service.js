import { AppError } from '../../utils/AppError.js';
import { loadProductOptionGroups } from '../catalog/options.service.js';
import * as products from '../catalog/products.repository.js';
import { checkScheduledTime, isOpenAt } from '../settings/schedule.js';
import { createSettingsService } from '../settings/settings.service.js';
import { isInsideGeofence } from '../../utils/geo.js';
import { createDiscountService } from '../promotions/discount.service.js';

const refuse = (code, message, itemIndex) => new AppError(422, code, message, itemIndex === undefined ? undefined : [{ itemIndex }]);

// Works out what an order would cost and whether it can be placed, without saving anything.
// Prices always come from the database, never from the app.
export function createQuoteService({ db }) {
  const settingsService = createSettingsService({ db });
  const discounts = createDiscountService({ db });

  async function priceItem(item, index) {
    const product = await products.findVisible(db, item.productId);
    if (!product) throw refuse('PRODUCT_UNAVAILABLE', 'A product in your cart is no longer on the menu.', index);
    if (!product.is_available) throw refuse('PRODUCT_UNAVAILABLE', `${product.name} is sold out.`, index);

    const groups = await loadProductOptionGroups(db, product.id);
    const given = new Map();
    for (const selection of item.selections) {
      if (given.has(selection.optionGroupId)) throw refuse('INVALID_SELECTION', 'Each option group can be sent only once.', index);
      given.set(selection.optionGroupId, selection.choiceIds);
    }
    for (const groupId of given.keys()) {
      if (!groups.some((group) => group.id === groupId)) throw refuse('INVALID_SELECTION', 'An option does not belong to this product.', index);
    }

    let unitPrice = product.base_price_centavos;
    const chosen = [];
    for (const group of groups) {
      const ids = given.get(group.id) ?? [];
      if (new Set(ids).size !== ids.length) throw refuse('INVALID_SELECTION', `Pick each ${group.name} choice only once.`, index);
      const max = group.selectionType === 'single' ? 1 : group.maxSelect;
      if (ids.length < group.minSelect) throw refuse('INVALID_SELECTION', `Choose at least ${group.minSelect} for ${group.name}.`, index);
      if (max !== null && ids.length > max) throw refuse('INVALID_SELECTION', `Choose at most ${max} for ${group.name}.`, index);

      const choices = ids.map((choiceId) => {
        const choice = group.choices.find((c) => c.id === choiceId);
        if (!choice) throw refuse('INVALID_SELECTION', `A choice does not belong to ${group.name}.`, index);
        if (!choice.isAvailable) throw refuse('CHOICE_UNAVAILABLE', `${choice.name} is sold out.`, index);
        return choice;
      });
      unitPrice += choices.reduce((sum, choice) => sum + choice.priceDeltaCentavos, 0);
      if (choices.length > 0) {
        chosen.push({
          optionGroupId: group.id,
          optionGroupName: group.name,
          choices: choices.map((c) => ({ id: c.id, name: c.name, priceDeltaCentavos: c.priceDeltaCentavos })),
        });
      }
    }

    return {
      productId: product.id,
      name: product.name,
      quantity: item.quantity,
      unitPriceCentavos: unitPrice,
      lineTotalCentavos: unitPrice * item.quantity,
      selections: chosen,
      note: item.note ?? null,
    };
  }

  return {
    // userId is the logged-in customer, if any; it decides which promotions they may use.
    async quote(body, now = new Date(), userId = null) {
      const settings = await settingsService.read();
      const scheduledFor = body.scheduledFor ? new Date(body.scheduledFor) : null;
      if (scheduledFor) {
        const problem = checkScheduledTime(settings, scheduledFor, now);
        if (problem) throw refuse(problem.code, problem.message);
      } else if (!isOpenAt(settings, now)) {
        throw refuse('SHOP_CLOSED', 'The shop is closed right now. You can schedule an order for later.');
      }

      const items = [];
      for (const [index, item] of body.items.entries()) items.push(await priceItem(item, index));
      const subtotalCentavos = items.reduce((sum, line) => sum + line.lineTotalCentavos, 0);

      const applied = await discounts.apply({ subtotalCentavos, userId, code: body.promoCode ?? null, now, nearby: isInsideGeofence(settings.location, body.location),
      });
      const discountCentavos = applied?.discountCentavos ?? 0;
      // A free item becomes an extra line at no charge.
      if (applied?.freeItem) {
        items.push({
          productId: applied.freeItem.id, name: applied.freeItem.name, quantity: 1,
          unitPriceCentavos: 0, lineTotalCentavos: 0, selections: [], note: null, isFree: true,
        });
      }

      return {
        orderType: body.orderType,
        scheduledFor: scheduledFor?.toISOString() ?? null,
        // Scheduled orders always wait for the shop's review (spec rule 7).
        requiresReview: scheduledFor !== null,
        items,
        subtotalCentavos,
        promotion: applied ? { id: applied.promotion.id, title: applied.promotion.title, offerType: applied.promotion.offer_type } : null,
        discountCentavos,
        totalCentavos: subtotalCentavos - discountCentavos,
      };
    },
  };
}

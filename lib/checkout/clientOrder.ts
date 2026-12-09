import { db } from '@/lib/firebase/client';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import { CATALOG_PRODUCTS } from '@/lib/data/catalog';
import {
  ShippingAddressSnapshotSchema,
  type Order,
  type OrderItemSnapshot,
  type ShippingAddressSnapshot,
} from '@/lib/schemas/order';
import type { CartLineItem } from '@/lib/cart/CartContext';
import type { SiteStoreSettings } from '@/lib/schemas/settings';

const DEFAULT_FREE_SHIPPING_THRESHOLD_PAISE = 39900; // ₹399
const DEFAULT_STANDARD_SHIPPING_FEE_PAISE = 4900; // ₹49
const GIFT_WRAP_FEE_PAISE = 9900; // ₹99
const ADMIN_WHATSAPP_NUMBER = '+913614556830';
const CLEAN_ADMIN_WHATSAPP = ADMIN_WHATSAPP_NUMBER.replace(/[^0-9]/g, '');

export interface ClientPlaceOrderInput {
  customerUid: string;
  customerEmail: string;
  shippingAddress: ShippingAddressSnapshot;
  items: CartLineItem[];
  paymentMethod?: string;
  includeGiftWrap?: boolean;
  orderNote?: string;
  idempotencyKey: string;
}

export interface ClientPlaceOrderResult {
  order: Order;
  adminWhatsappUrl: string;
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): T {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      result[key] = value;
    }
  }
  return result as T;
}

function buildAdminWhatsappUrl(order: Order, orderNote?: string): string {
  const itemsSummary = order.items
    .map(
      (it) =>
        `• ${it.quantity}x ${it.productName}${it.variantTitle ? ` (${it.variantTitle})` : ''} - ₹${(it.totalPaise / 100).toFixed(0)}`
    )
    .join('\n');

  const totalRupees = (order.totalPaise / 100).toFixed(0);
  const orderDate = new Date(order.createdAt).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const siteUrl =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://dimsglow.com';

  const addr = order.shippingAddress;
  const whatsappMessage = [
    `🚨 *NEW ORDER RECEIVED - DIMSGLOW COSMETICS*`,
    `━━━━━━━━━━━━━━━━━━━━━━━━`,
    `📦 *Order Number:* ${order.orderNumber}`,
    `👤 *Customer Name:* ${addr.fullName}`,
    `📞 *Customer Phone:* ${addr.phone}`,
    `✉️ *Customer Email:* ${order.customerEmail}`,
    ``,
    `📍 *Delivery Address:*`,
    `${addr.addressLine1}${addr.addressLine2 ? `, ${addr.addressLine2}` : ''}`,
    `${addr.city}, ${addr.state} - ${addr.postalCode}`,
    `Country: India`,
    ``,
    `🛍️ *Ordered Items:*`,
    itemsSummary,
    ...(orderNote ? ['', `📝 *Delivery Note:* ${orderNote}`] : []),
    ``,
    `💰 *Total Amount:* ₹${totalRupees}`,
    `💵 *Payment Method:* Cash on Delivery (COD)`,
    `🕒 *Order Date:* ${orderDate}`,
    `━━━━━━━━━━━━━━━━━━━━━━━━`,
    `🔗 *Manage in Admin Console:*`,
    `${siteUrl}/admin/orders`,
  ].join('\n');

  return `https://wa.me/${CLEAN_ADMIN_WHATSAPP}?text=${encodeURIComponent(whatsappMessage)}`;
}

/**
 * Places an order directly via Firebase client SDK when Next.js /api routes
 * are unavailable (e.g. Vite SPA / static Netlify hosting).
 */
export async function placeOrderDirectClient(
  input: ClientPlaceOrderInput
): Promise<ClientPlaceOrderResult> {
  if (!input.items || input.items.length === 0) {
    throw new Error('Your cart is empty');
  }

  const validatedAddress = ShippingAddressSnapshotSchema.parse(input.shippingAddress);
  const cleanAddress: ShippingAddressSnapshot = stripUndefined({
    ...validatedAddress,
    addressLine2: validatedAddress.addressLine2?.trim() || undefined,
  });

  // 1. Check idempotency among this customer's orders (compliant with firestore.rules)
  try {
    const existingSnap = await getDocs(
      query(collection(db, 'orders'), where('customerUid', '==', input.customerUid))
    );
    const existingDoc = existingSnap.docs.find(
      (d) => (d.data() as Order).idempotencyKey === input.idempotencyKey
    );
    if (existingDoc) {
      const existingOrder = existingDoc.data() as Order;
      return {
        order: existingOrder,
        adminWhatsappUrl: buildAdminWhatsappUrl(existingOrder, input.orderNote),
      };
    }
  } catch (err) {
    console.warn('Idempotency pre-check skipped:', err);
  }

  // 2. Fetch store shipping settings if present
  let storeSettings: Partial<SiteStoreSettings> | undefined;
  try {
    const settingsSnap = await getDoc(doc(db, 'siteSettings', 'general'));
    if (settingsSnap.exists()) {
      storeSettings = settingsSnap.data() as Partial<SiteStoreSettings>;
    }
  } catch {
    // Use defaults
  }

  // 3. Resolve canonical item pricing from catalog or Firestore products
  const validatedItems: OrderItemSnapshot[] = [];
  let subtotalPaise = 0;

  for (const cartItem of input.items) {
    if (cartItem.quantity <= 0 || cartItem.quantity > 10) {
      throw new Error(`Invalid quantity ${cartItem.quantity} for ${cartItem.productName}`);
    }

    let catalogProduct = CATALOG_PRODUCTS.find((p) => p.id === cartItem.productId);
    if (!catalogProduct) {
      try {
        const prodDoc = await getDoc(doc(db, 'products', cartItem.productId));
        if (prodDoc.exists()) {
          catalogProduct = prodDoc.data() as (typeof CATALOG_PRODUCTS)[number];
        }
      } catch {
        // Fallback to cart snapshot if read fails
      }
    }

    const variant = catalogProduct
      ? cartItem.variantId
        ? catalogProduct.variants?.find((v) => v.id === cartItem.variantId)
        : catalogProduct.variants?.[0]
      : undefined;

    const unitPricePaise = variant?.pricePaise ?? catalogProduct?.pricePaise ?? cartItem.unitPricePaise;
    const itemTotalPaise = unitPricePaise * cartItem.quantity;
    subtotalPaise += itemTotalPaise;

    validatedItems.push(
      stripUndefined({
        productId: catalogProduct?.id || cartItem.productId,
        productName: catalogProduct?.name || cartItem.productName,
        variantId: variant?.id || cartItem.variantId,
        variantTitle: variant?.title || cartItem.variantTitle,
        sku: variant?.sku || `${cartItem.productId}-default`,
        unitPricePaise,
        quantity: cartItem.quantity,
        totalPaise: itemTotalPaise,
        imageUrl: variant?.imageUrl || catalogProduct?.media?.[0]?.secureUrl || cartItem.imageUrl,
      })
    );
  }

  const freeShippingThresholdPaise =
    storeSettings?.freeDeliveryThresholdRupees != null
      ? storeSettings.freeDeliveryThresholdRupees * 100
      : DEFAULT_FREE_SHIPPING_THRESHOLD_PAISE;
  const standardShippingFeePaise =
    storeSettings?.standardShippingFeeRupees != null
      ? storeSettings.standardShippingFeeRupees * 100
      : DEFAULT_STANDARD_SHIPPING_FEE_PAISE;

  const shippingFeePaise = subtotalPaise >= freeShippingThresholdPaise ? 0 : standardShippingFeePaise;
  const giftWrapFeePaise = input.includeGiftWrap ? GIFT_WRAP_FEE_PAISE : 0;
  const totalPaise = Math.max(0, subtotalPaise + shippingFeePaise + giftWrapFeePaise);

  const timestamp = Date.now();
  const orderNumber = `DG-2026-${Math.floor(100000 + Math.random() * 900000)}`;
  const orderId = `ord_${timestamp}_${Math.random().toString(36).substring(2, 7)}`;

  const orderData: Order = {
    id: orderId,
    orderNumber,
    customerUid: input.customerUid,
    customerEmail: input.customerEmail,
    shippingAddress: cleanAddress,
    items: validatedItems,
    subtotalPaise,
    discountPaise: 0,
    shippingFeePaise,
    taxPaise: 0,
    totalPaise,
    currency: 'INR',
    status: 'placed',
    paymentStatus: 'pending',
    paymentMethod: input.paymentMethod || 'cod',
    idempotencyKey: input.idempotencyKey,
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  // 4. Create order in Firestore (allowed for any signed-in user per firestore.rules)
  await setDoc(doc(db, 'orders', orderId), orderData);

  // 5. Non-blocking customer profile stats update
  try {
    await setDoc(
      doc(db, 'customers', input.customerUid),
      {
        uid: input.customerUid,
        email: input.customerEmail,
        displayName: cleanAddress.fullName,
        phone: cleanAddress.phone,
        role: 'customer',
        status: 'active',
        lastOrderAt: timestamp,
        totalOrders: increment(1),
        totalSpendPaise: increment(totalPaise),
        updatedAt: timestamp,
      },
      { merge: true }
    );
  } catch (custErr) {
    console.warn('Customer profile sync warning:', custErr);
  }

  return {
    order: orderData,
    adminWhatsappUrl: buildAdminWhatsappUrl(orderData, input.orderNote),
  };
}

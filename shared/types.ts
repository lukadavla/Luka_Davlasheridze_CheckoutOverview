import type { OrderStatus } from './lifecycle.js';
export type { OrderStatus } from './lifecycle.js';

export interface Product {
  id: number;
  name: string;
  category: string;
  description: string;
  material: string;
  dimensions: string;
  image: string;
  priceCents: number;
  stock: number;
}

export interface OrderItem {
  productId: number;
  name: string;
  quantity: number;
  unitPriceCents: number;
}

export interface Order {
  id: number;
  status: OrderStatus;
  history: { status: OrderStatus; changedAt: string }[];
  createdAt: string;
  subtotalCents: number;
  totalCents: number;
  items: OrderItem[];
}

export interface OrderPage {
  orders: Order[];
  /** Pass as `before` to load the next page. Null on the last page. */
  nextCursor: number | null;
}

export interface User {
  name: string;
  email: string;
}

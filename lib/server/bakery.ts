import { AppError } from "./errors";
import "server-only";
import { notFound } from "next/navigation";

export function bakeryEnabled() {
  return process.env.BAKERY_INGREDIENTS_ENABLED === "true";
}

export function assertBakeryEnabled() {
  if (!bakeryEnabled()) notFound();
}

export function assertBakeryWriteEnabled() {
  if (!bakeryEnabled()) throw new AppError("FORBIDDEN", "Ingredient and recipe management is disabled.");
}

export function productionEnabled() {
  return bakeryEnabled() && process.env.BAKERY_PRODUCTION_ENABLED === "true";
}

export function assertProductionEnabled() {
  if (!productionEnabled()) notFound();
}

export function assertProductionWriteEnabled() {
  if (!productionEnabled()) throw new AppError("FORBIDDEN", "Production is disabled.");
}

export function ordersEnabled() {
  return process.env.BAKERY_ORDERS_ENABLED === "true";
}

export function reservationsEnabled() {
  return ordersEnabled() && process.env.BAKERY_RESERVATIONS_ENABLED === "true";
}

export function assertOrdersEnabled() {
  if (!ordersEnabled()) notFound();
}

export function assertOrdersWriteEnabled() {
  if (!ordersEnabled()) throw new AppError("FORBIDDEN", "ระบบคำสั่งซื้อยังปิดใช้งาน");
}

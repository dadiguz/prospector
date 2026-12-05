"use server";

import { signIn, signOut } from "@/auth";
import { loginDemo } from "@/auth.config";

export async function entrarConGoogle() {
  await signIn("google", { redirectTo: "/" });
}

export async function entrarDemo() {
  if (!loginDemo) throw new Error("No disponible.");
  await signIn("demo", { redirectTo: "/" });
}

export async function salir() {
  await signOut({ redirectTo: "/login" });
}

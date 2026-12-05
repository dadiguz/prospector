import type { Metadata } from "next";
import { Inter, Newsreader } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/toaster";

const ui = Inter({ variable: "--font-ui", subsets: ["latin"] });
const title = Newsreader({ variable: "--font-title", subsets: ["latin"], weight: ["400", "500"] });

export const metadata: Metadata = {
  title: "Prospector",
  description: "Prospección con evidencia, revisión humana y aprendizaje.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es" className={`${ui.variable} ${title.variable} antialiased`}>
      <body className="min-h-screen">
        {children}
        <Toaster />
      </body>
    </html>
  );
}

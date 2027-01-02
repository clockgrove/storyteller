import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

import { welcome } from "./welcome.ts";
import "@fontsource-variable/literata/index.css";
import "./style.css";

export const metadata: Metadata = { title: welcome.name, robots: { index: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, interactiveWidget: "resizes-content" };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}

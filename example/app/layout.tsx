import type { ReactNode } from "react";
import "./globals.css";

export const metadata = { title: "PayWay example" };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <main>{children}</main>
        <footer>
          We accept:
          <img src="/we-accept-aba-khqr.svg" alt="ABA and KHQR" width={72} height={20} />
        </footer>
      </body>
    </html>
  );
}

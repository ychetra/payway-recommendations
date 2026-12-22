"use client";
import { useEffect, useRef, useState } from "react";

declare const AbaPayway: { checkout(): void };

type Checkout = {
  tranId: string;
  action: string;
  fields: Record<string, string>;
  resultUrl: string;
};

const SCRIPT = "https://checkout.payway.com.kh/plugins/checkout2-0.js";

export function PayButton({ planId }: { planId: string }) {
  const [checkout, setCheckout] = useState<Checkout | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const opened = useRef<string | null>(null);

  // Load ABA's script early. It is slow to get ready.
  useEffect(() => {
    if (document.querySelector(`script[src="${SCRIPT}"]`)) return;
    const script = document.createElement("script");
    script.src = SCRIPT;
    document.head.appendChild(script);
  }, []);

  // Open the popup after React has rendered the hidden form.
  useEffect(() => {
    if (!checkout) return;
    const startedAt = Date.now();

    const timer = setInterval(() => {
      if (typeof AbaPayway !== "undefined") {
        clearInterval(timer);
        if (opened.current === checkout.tranId) return;
        opened.current = checkout.tranId;
        AbaPayway.checkout();
      } else if (Date.now() - startedAt > 15_000) {
        clearInterval(timer);
        setError("Could not load ABA checkout. Please try again.");
        setCheckout(null);
      }
    }, 100);

    return () => clearInterval(timer);
  }, [checkout]);

  // Ask our own server if the order is paid.
  useEffect(() => {
    if (!checkout) return;
    const { tranId, resultUrl } = checkout;
    const stopAt = Date.now() + 15 * 60_000;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;

    async function poll() {
      let status = "unknown";
      try {
        const res = await fetch(`/api/orders/${tranId}/status`);
        if (res.ok) status = (await res.json()).status;
      } catch {
        // A network error says nothing about the payment. Try again.
      }
      if (stopped) return;

      const done = status === "paid" || status === "failed";
      if (done || Date.now() > stopAt) {
        window.location.assign(resultUrl);
      } else {
        timer = setTimeout(poll, 3_000);
      }
    }

    timer = setTimeout(poll, 3_000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [checkout]);

  async function pay() {
    setStarting(true);
    setError(null);
    try {
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planId }),
      });
      if (!res.ok) throw new Error();
      setCheckout(await res.json());
    } catch {
      setError("Could not start the checkout. Please try again.");
    } finally {
      setStarting(false);
    }
  }

  return (
    <>
      <button
        className="pay-method"
        onClick={pay}
        disabled={starting || checkout !== null}
      >
        <img src="/aba-khqr.svg" alt="" width={40} height={40} />
        <span>
          <strong>ABA KHQR</strong>
          <small>
            {checkout ? "Waiting for payment…" : "Scan to pay with any banking app"}
          </small>
        </span>
      </button>
      {error && <p role="alert">{error}</p>}

      {/* ABA's script looks for this exact id and target */}
      {checkout && (
        <form
          id="aba_merchant_request"
          target="aba_webservice"
          method="POST"
          action={checkout.action}
          hidden
        >
          {Object.entries(checkout.fields).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
        </form>
      )}
    </>
  );
}

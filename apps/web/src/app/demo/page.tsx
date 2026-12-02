import Script from "next/script";
import { API_URL, DEMO_BOT_KEY } from "@/lib/api";

export const metadata = { title: "Widget demo: Quillmate (fictional) | Groundwork" };

const plans = [
  ["Free", "$0", "5 invoices / month"],
  ["Starter", "$12", "Unlimited invoices, reminders"],
  ["Pro", "$29", "3 users, multi-currency, Xero sync"],
  ["Business", "$79", "10 users, API, SSO"],
];

export default function DemoSite() {
  return (
    <div className="bg-white">
      <div className="bg-amber-50 px-6 py-2 text-center text-xs text-amber-800">
        This is a mock website for a <b>fictional</b> company. The chat bubble in the bottom-right corner is the real Groundwork
        widget, added with one script tag.
      </div>

      <section className="bg-gradient-to-b from-teal-50 to-white">
        <div className="mx-auto max-w-5xl px-6 py-20">
          <div className="text-sm font-semibold text-teal-700">◆ Quillmate</div>
          <h1 className="mt-3 max-w-2xl text-4xl font-bold tracking-tight">Invoicing that gets you paid faster.</h1>
          <p className="mt-4 max-w-xl text-gray-600">
            Send professional invoices, accept card payments and chase late payers automatically. Questions? Ask our assistant in
            the corner.
          </p>
        </div>
      </section>

      <section className="mx-auto grid max-w-5xl gap-4 px-6 pb-16 md:grid-cols-4">
        {plans.map(([name, price, text]) => (
          <div key={name} className="rounded-xl border border-gray-200 p-5">
            <div className="font-semibold">{name}</div>
            <div className="mt-2 text-2xl font-bold">
              {price}
              <span className="text-sm font-normal text-gray-500">/mo</span>
            </div>
            <div className="mt-2 text-sm text-gray-600">{text}</div>
          </div>
        ))}
      </section>

      <section className="border-t border-gray-100 bg-gray-50">
        <div className="mx-auto max-w-5xl px-6 py-12">
          <h2 className="font-semibold">Embed code used on this page</h2>
          <pre className="mt-3 overflow-x-auto rounded-xl bg-gray-900 p-4 text-xs text-gray-100">
            {`<script src="https://YOUR-GROUNDWORK-SITE/widget.js"
        data-bot="${DEMO_BOT_KEY}"
        data-api="${API_URL}"
        defer></script>`}
          </pre>
        </div>
      </section>

      <Script src="/widget.js" data-bot={DEMO_BOT_KEY} data-api={API_URL} data-open="true" strategy="afterInteractive" />
    </div>
  );
}

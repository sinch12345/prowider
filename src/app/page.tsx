import Link from "next/link";

const links = [
  { href: "/request-service", title: "Request a service", text: "Customer enquiry form" },
  { href: "/dashboard", title: "Provider dashboard", text: "Live leads, quotas, search and filters" },
  { href: "/test-tools", title: "Test tools", text: "Protected: concurrency, webhooks, retries" },
];

export default function Home() {
  return (
    <main className="mx-auto max-w-2xl p-8">
      <h1 className="mb-2 text-3xl font-bold">Prowider</h1>
      <p className="mb-6 text-gray-600">
        Lead generation with automatic distribution to service providers.
      </p>
      <div className="space-y-3">
        {links.map((l) => (
          <Link key={l.href} href={l.href} className="block rounded-lg border border-gray-300 p-4 hover:bg-gray-50">
            <div className="font-semibold">{l.title}</div>
            <div className="text-sm text-gray-600">{l.text}</div>
          </Link>
        ))}
      </div>
    </main>
  );
}
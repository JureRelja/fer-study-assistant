import { Suspense } from "react";
import { connection } from "next/server";
import { createPublicClient } from "@/lib/supabase";

// Connection test: reads the `todos` table through the Data API.
async function Todos() {
  await connection(); // fresh data on every request
  const { data, error } = await createPublicClient().from("todos").select("id, title");
  if (error) return <p className="text-red-600">Error: {error.message}</p>;
  return (
    <ul className="list-disc pl-6">
      {data.map((t) => <li key={t.id}>{t.title}</li>)}
    </ul>
  );
}

export default function Page() {
  return (
    <main className="p-8">
      <h1 className="mb-4 text-xl font-semibold">Supabase connection test</h1>
      <Suspense fallback={<p>Loading…</p>}>
        <Todos />
      </Suspense>
    </main>
  );
}

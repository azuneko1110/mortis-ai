import type { Route } from "./+types/home";

export function meta() {
  return [
    { title: "Mortis AI" },
    {
      name: "description",
      content: "The frontend foundation for an AI companion experience.",
    },
  ] satisfies ReturnType<Route.MetaFunction>;
}

export default function Home() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 className="text-4xl font-semibold tracking-tight">Mortis AI</h1>
      <p className="max-w-md text-lg text-gray-600">
        The foundation for your future AI companion. More to come.
      </p>
    </main>
  );
}

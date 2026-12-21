import { ButtonLink, Card } from "@/components/ui";

export default function NotFound() {
  return (
    <Card className="mx-auto max-w-lg text-center">
      <h1 className="text-xl font-semibold">Not found</h1>
      <p className="mt-2 text-slate-600">That page or record doesn&rsquo;t exist.</p>
      <ButtonLink href="/" className="mt-4">
        Go home
      </ButtonLink>
    </Card>
  );
}

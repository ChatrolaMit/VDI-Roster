import { ButtonLink, Card } from "@/components/ui";

export default function Forbidden() {
  return (
    <Card className="mx-auto max-w-lg text-center">
      <h1 className="text-xl font-semibold">You don&rsquo;t have access to this page</h1>
      <p className="mt-2 text-slate-600">If you think you should, please ask an admin.</p>
      <ButtonLink href="/" className="mt-4">
        Go home
      </ButtonLink>
    </Card>
  );
}

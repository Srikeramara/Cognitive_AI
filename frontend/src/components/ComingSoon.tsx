import { Construction } from "lucide-react";

import { Card, EmptyState } from "@/components/ui";

/** Temporary placeholder while a screen is being built. */
export function ComingSoon({ title }: { title: string }) {
  return (
    <Card>
      <EmptyState icon={<Construction className="size-6" />} title={title} description="This screen is being built." />
    </Card>
  );
}

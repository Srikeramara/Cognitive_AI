import { Compass } from "lucide-react";

import { useAuth, HOME_FOR_ROLE } from "@/auth/AuthProvider";
import { ButtonLink, EmptyState } from "@/components/ui";

export default function NotFoundPage() {
  const { user } = useAuth();
  return (
    <div className="grid min-h-dvh place-items-center px-4">
      <EmptyState
        icon={<Compass className="size-6" />}
        title="We couldn't find that page"
        description="The link may be old, or you may not have access to it."
        action={<ButtonLink to={user ? HOME_FOR_ROLE[user.role] : "/login"}>Go to home</ButtonLink>}
      />
    </div>
  );
}

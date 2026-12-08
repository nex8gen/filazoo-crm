import type { FormEvent } from "react";
import { LockKeyhole } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type PasswordFormControls = {
  password: string;
  confirmation: string;
  busy: boolean;
  error: string;
  onPasswordChange: (value: string) => void;
  onConfirmationChange: (value: string) => void;
  onSubmit: (event: FormEvent) => void;
};

export function CustomerPortalPasswordForm({ email, login, controls }: {
  email: string;
  login: boolean;
  controls?: PasswordFormControls;
}) {
  const fields = <>
    <label className="block text-sm">
      Your email
      <Input value={email} readOnly disabled={!controls} autoComplete="username" className="mt-1" />
    </label>
    <label className="block text-sm">
      {login ? "Password" : "Create a password"}
      <Input type="password" value={controls?.password ?? ""} disabled={!controls} required
        onChange={event => controls?.onPasswordChange(event.target.value)} minLength={login ? 1 : 12} maxLength={72}
        autoComplete={login ? "current-password" : "new-password"} className="mt-1" />
    </label>
    {!login && <>
      <p className="text-xs text-muted-foreground">Use 12–72 characters with uppercase, lowercase, a number, and a symbol.</p>
      <label className="block text-sm">
        Confirm password
        <Input type="password" value={controls?.confirmation ?? ""} disabled={!controls} required
          onChange={event => controls?.onConfirmationChange(event.target.value)} autoComplete="new-password" className="mt-1" />
      </label>
    </>}
    {controls?.error && <p role="alert" className="text-sm text-destructive">{controls.error}</p>}
    <Button type={controls ? "submit" : "button"} disabled={!controls || controls.busy} className="w-full">
      <LockKeyhole />{controls?.busy ? "Please wait…" : login ? "Sign in" : "Secure my account"}
    </Button>
    <p className="text-xs text-muted-foreground">
      {login ? "Forgot your password? Contact your sales representative for help." : "This QR code grants access to this invoice. Keep it private. After setting a password, future scans require sign-in."}
    </p>
  </>;
  return controls
    ? <form onSubmit={controls.onSubmit} className="space-y-4">{fields}</form>
    : <div className="space-y-4">{fields}</div>;
}

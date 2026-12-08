import { readMobileSession } from "@/lib/mobile/auth";

export function GET(request: Request) {
  return readMobileSession(request);
}

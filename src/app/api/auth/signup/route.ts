import { database } from "@/server/database";
import { clientIp, errorResponse, json, readJson, stringField } from "@/server/http";
import { signup } from "@/server/auth/service";

export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    const result = await signup(database(), {
      email: stringField(body, "email"),
      password: stringField(body, "password"),
      ip: clientIp(request),
    });

    // No mail delivery exists yet. Outside production the token is returned so
    // the flow can be exercised; in production it is withheld and the user is
    // told to check their inbox (delivery lands in Phase 1b).
    return json(
      {
        userId: result.userId,
        ...(process.env.NODE_ENV === "production" ? {} : { verificationToken: result.verificationToken }),
      },
      201,
    );
  } catch (error) {
    return errorResponse(error);
  }
}

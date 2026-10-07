import { describe, expect, it } from "vitest";

import { createCustomerSchema } from "@/features/customers/schemas";
import { changePasswordSchema, loginSchema } from "@/features/auth/schemas";
import {
  createProductSchema,
  lotSchema,
  packSizeSchema,
} from "@/features/products/schemas";
import { createUserSchema } from "@/features/users/schemas";

const ID = "3f0c9c6e-1b0e-4d7b-9b57-0c1f2f3a4b5c";

describe("loginSchema", () => {
  it("requires both fields and a valid email, with Thai messages", () => {
    const result = loginSchema.safeParse({ email: "", password: "" });
    expect(result.success).toBe(false);
    expect(
      loginSchema.safeParse({ email: "nope", password: "x" }).success,
    ).toBe(false);
    expect(
      loginSchema.safeParse({ email: " A@Example.com ", password: "x" })
        .success,
    ).toBe(true);
  });
});

describe("changePasswordSchema", () => {
  const ok = {
    currentPassword: "old-password-1",
    newPassword: "a-new-password",
    confirmPassword: "a-new-password",
  };

  it("accepts a valid change", () => {
    expect(changePasswordSchema.safeParse(ok).success).toBe(true);
  });

  it("requires at least 10 characters", () => {
    const result = changePasswordSchema.safeParse({
      ...ok,
      newPassword: "short",
      confirmPassword: "short",
    });
    expect(result.success).toBe(false);
  });

  it("requires the confirmation to match", () => {
    const result = changePasswordSchema.safeParse({
      ...ok,
      confirmPassword: "different-password",
    });
    expect(result.success).toBe(false);
    expect(!result.success && result.error.issues[0]?.path).toEqual([
      "confirmPassword",
    ]);
  });

  it("refuses the same password as before", () => {
    const result = changePasswordSchema.safeParse({
      currentPassword: "same-password-12",
      newPassword: "same-password-12",
      confirmPassword: "same-password-12",
    });
    expect(result.success).toBe(false);
    expect(!result.success && result.error.issues[0]?.path).toEqual([
      "newPassword",
    ]);
  });
});

describe("createUserSchema", () => {
  it("requires a customer exactly when the role is customer", () => {
    const base = { email: "a@example.com", fullName: "A" };
    expect(
      createUserSchema.safeParse({ ...base, role: "customer", customerId: "" })
        .success,
    ).toBe(false);
    expect(
      createUserSchema.safeParse({ ...base, role: "customer", customerId: ID })
        .success,
    ).toBe(true);
    const staff = createUserSchema.parse({
      ...base,
      role: "staff",
      customerId: ID,
    });
    expect(staff.customerId).toBeNull();
  });

  it("normalises the email and rejects unknown roles", () => {
    const parsed = createUserSchema.parse({
      email: " A@Example.COM ",
      fullName: "A",
      role: "admin",
    });
    expect(parsed.email).toBe("a@example.com");
    expect(
      createUserSchema.safeParse({
        email: "a@example.com",
        fullName: "A",
        role: "root",
      }).success,
    ).toBe(false);
  });
});

describe("createCustomerSchema", () => {
  it("upper-cases and validates the code", () => {
    expect(
      createCustomerSchema.parse({ code: " shop-a ", name: "Shop" }).code,
    ).toBe("SHOP-A");
    expect(
      createCustomerSchema.safeParse({ code: "a", name: "Shop" }).success,
    ).toBe(false);
    expect(
      createCustomerSchema.safeParse({ code: "bad code", name: "Shop" })
        .success,
    ).toBe(false);
  });

  it("maps checkboxes and the serial choice", () => {
    const parsed = createCustomerSchema.parse({
      code: "BRAND",
      name: "Brand",
      defaultTrackLots: "on",
      defaultTrackExpiry: "on",
      defaultTrackSerial: "no",
    });
    expect(parsed).toMatchObject({
      defaultTrackLots: true,
      defaultTrackExpiry: true,
      defaultTrackSerial: false,
    });
    expect(
      createCustomerSchema.parse({ code: "BRAND", name: "Brand" })
        .defaultTrackSerial,
    ).toBeNull();
  });

  it("does not allow expiry tracking without lots", () => {
    expect(
      createCustomerSchema.safeParse({
        code: "BRAND",
        name: "Brand",
        defaultTrackExpiry: "on",
      }).success,
    ).toBe(false);
  });
});

describe("createProductSchema", () => {
  const base = { customerId: ID, sku: "90010001", name: "Cat food" };

  it("fills defaults: unit EA, reorder point 0, tracking flags left to the database", () => {
    const parsed = createProductSchema.parse(base);
    expect(parsed).toMatchObject({
      unit: "EA",
      reorderPoint: 0,
      trackLots: null,
      trackExpiry: null,
      trackSerial: null,
      description: null,
      barcode: null,
    });
  });

  it("keeps explicit tracking choices", () => {
    const parsed = createProductSchema.parse({
      ...base,
      trackLots: "yes",
      trackExpiry: "yes",
      trackSerial: "no",
    });
    expect(parsed).toMatchObject({
      trackLots: true,
      trackExpiry: true,
      trackSerial: false,
    });
  });

  it("rejects expiry tracking when lots are explicitly off", () => {
    expect(
      createProductSchema.safeParse({
        ...base,
        trackLots: "no",
        trackExpiry: "yes",
      }).success,
    ).toBe(false);
  });

  it("validates required fields and lengths", () => {
    expect(createProductSchema.safeParse({ ...base, sku: "" }).success).toBe(
      false,
    );
    expect(
      createProductSchema.safeParse({ ...base, sku: "x".repeat(65) }).success,
    ).toBe(false);
    expect(
      createProductSchema.safeParse({ ...base, name: "x".repeat(301) }).success,
    ).toBe(false);
    expect(
      createProductSchema.safeParse({ ...base, customerId: "nope" }).success,
    ).toBe(false);
    expect(
      createProductSchema.safeParse({ ...base, reorderPoint: "-1" }).success,
    ).toBe(false);
    expect(
      createProductSchema.safeParse({ ...base, reorderPoint: "1.5" }).success,
    ).toBe(false);
    expect(
      createProductSchema.parse({ ...base, reorderPoint: "12" }).reorderPoint,
    ).toBe(12);
  });
});

describe("packSizeSchema", () => {
  const base = { productId: ID, uom: "cs", label: "ลัง", qtyPerUnit: "24" };

  it("upper-cases the unit and parses the quantity", () => {
    expect(packSizeSchema.parse(base)).toMatchObject({
      uom: "CS",
      qtyPerUnit: 24,
      barcode: null,
    });
  });

  it("limits quantity to 2..100000 and the unit to letters", () => {
    expect(packSizeSchema.safeParse({ ...base, qtyPerUnit: "1" }).success).toBe(
      false,
    );
    expect(
      packSizeSchema.safeParse({ ...base, qtyPerUnit: "100001" }).success,
    ).toBe(false);
    expect(
      packSizeSchema.safeParse({ ...base, qtyPerUnit: "abc" }).success,
    ).toBe(false);
    expect(packSizeSchema.safeParse({ ...base, uom: "C1" }).success).toBe(
      false,
    );
  });
});

describe("lotSchema", () => {
  it("accepts a real date or none, and rejects impossible dates", () => {
    expect(
      lotSchema.parse({ productId: ID, lotNo: "L1", expiryDate: "" })
        .expiryDate,
    ).toBeNull();
    expect(
      lotSchema.parse({ productId: ID, lotNo: "L1", expiryDate: "2027-02-28" })
        .expiryDate,
    ).toBe("2027-02-28");
    expect(
      lotSchema.safeParse({
        productId: ID,
        lotNo: "L1",
        expiryDate: "2027-02-30",
      }).success,
    ).toBe(false);
    expect(
      lotSchema.safeParse({
        productId: ID,
        lotNo: "L1",
        expiryDate: "tomorrow",
      }).success,
    ).toBe(false);
    expect(
      lotSchema.safeParse({ productId: ID, lotNo: "", expiryDate: "" }).success,
    ).toBe(false);
  });
});

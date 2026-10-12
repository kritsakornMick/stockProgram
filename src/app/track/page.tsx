import { SearchIcon } from "lucide-react";
import type { Metadata } from "next";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const metadata: Metadata = { title: "ติดตามพัสดุ · Pinnacle Express" };

// The tracking form. It is plain HTML: /track/go cleans the code and sends the visitor to
// /track/<code>, so the page works without JavaScript.
export default function TrackFormPage() {
  return (
    <div className="flex flex-col gap-5">
      <h1 className="text-[28px] font-bold">ติดตามพัสดุ</h1>
      <p className="text-base text-muted-foreground">
        กรอกรหัสติดตามพัสดุ 12 ตัวที่ร้านค้าส่งให้คุณ
      </p>
      <form
        method="get"
        action="/track/go"
        className="flex flex-col gap-3"
        data-testid="track-form"
      >
        <label htmlFor="code" className="text-base font-semibold">
          รหัสติดตามพัสดุ
        </label>
        <Input
          id="code"
          name="code"
          required
          maxLength={40}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          className="h-14 font-mono text-lg"
          data-testid="track-code"
        />
        <Button type="submit" className="h-14 text-lg">
          <SearchIcon aria-hidden="true" />
          ตรวจสอบสถานะ
        </Button>
      </form>
    </div>
  );
}

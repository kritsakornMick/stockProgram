export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  public: {
    Tables: {
      app_settings: {
        Row: {
          key: string;
          updated_at: string;
          updated_by: string | null;
          value: NonNullable<Json>;
        };
        ComputedFields: never;
        Insert: {
          key: string;
          updated_at?: string;
          updated_by?: string | null;
          value: NonNullable<Json>;
        };
        Update: {
          key?: string;
          updated_at?: string;
          updated_by?: string | null;
          value?: NonNullable<Json>;
        };
        Relationships: [];
      };
      audit_log: {
        Row: {
          action: string;
          actor_id: string | null;
          created_at: string;
          id: number;
          new_data: Json | null;
          old_data: Json | null;
          record_id: string;
          table_name: string;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          actor_id?: string | null;
          created_at?: string;
          id?: never;
          new_data?: Json | null;
          old_data?: Json | null;
          record_id: string;
          table_name: string;
        };
        Update: {
          action?: string;
          actor_id?: string | null;
          created_at?: string;
          id?: never;
          new_data?: Json | null;
          old_data?: Json | null;
          record_id?: string;
          table_name?: string;
        };
        Relationships: [];
      };
      customers: {
        Row: {
          address: string | null;
          code: string;
          contact_name: string | null;
          created_at: string;
          default_track_expiry: boolean;
          default_track_lots: boolean;
          default_track_serial: boolean | null;
          email: string | null;
          id: string;
          is_active: boolean;
          name: string;
          phone: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          address?: string | null;
          code: string;
          contact_name?: string | null;
          created_at?: string;
          default_track_expiry?: boolean;
          default_track_lots?: boolean;
          default_track_serial?: boolean | null;
          email?: string | null;
          id?: string;
          is_active?: boolean;
          name: string;
          phone?: string | null;
          updated_at?: string;
        };
        Update: {
          address?: string | null;
          code?: string;
          contact_name?: string | null;
          created_at?: string;
          default_track_expiry?: boolean;
          default_track_lots?: boolean;
          default_track_serial?: boolean | null;
          email?: string | null;
          id?: string;
          is_active?: boolean;
          name?: string;
          phone?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      idempotency_keys: {
        Row: {
          actor_id: string | null;
          created_at: string;
          key: string;
          request_hash: string;
          response: Json | null;
          rpc_name: string;
        };
        ComputedFields: never;
        Insert: {
          actor_id?: string | null;
          created_at?: string;
          key: string;
          request_hash: string;
          response?: Json | null;
          rpc_name: string;
        };
        Update: {
          actor_id?: string | null;
          created_at?: string;
          key?: string;
          request_hash?: string;
          response?: Json | null;
          rpc_name?: string;
        };
        Relationships: [];
      };
      locations: {
        Row: {
          code: string;
          created_at: string;
          id: string;
          is_active: boolean;
          kind: Database["public"]["Enums"]["location_kind"];
          qr_code: string;
          updated_at: string;
          warehouse_id: string;
        };
        ComputedFields: never;
        Insert: {
          code: string;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          kind?: Database["public"]["Enums"]["location_kind"];
          qr_code?: string;
          updated_at?: string;
          warehouse_id: string;
        };
        Update: {
          code?: string;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          kind?: Database["public"]["Enums"]["location_kind"];
          qr_code?: string;
          updated_at?: string;
          warehouse_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "locations_warehouse_id_fkey";
            columns: ["warehouse_id"];
            isOneToOne: false;
            referencedRelation: "warehouses";
            referencedColumns: ["id"];
          },
        ];
      };
      lots: {
        Row: {
          created_at: string;
          expiry_date: string | null;
          id: string;
          lot_no: string;
          product_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          expiry_date?: string | null;
          id?: string;
          lot_no: string;
          product_id: string;
        };
        Update: {
          created_at?: string;
          expiry_date?: string | null;
          id?: string;
          lot_no?: string;
          product_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "lots_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
        ];
      };
      product_uoms: {
        Row: {
          barcode: string | null;
          created_at: string;
          id: string;
          is_active: boolean;
          label: string;
          product_id: string;
          qty_per_unit: number;
          uom: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          barcode?: string | null;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          label: string;
          product_id: string;
          qty_per_unit: number;
          uom: string;
          updated_at?: string;
        };
        Update: {
          barcode?: string | null;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          label?: string;
          product_id?: string;
          qty_per_unit?: number;
          uom?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "product_uoms_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
        ];
      };
      products: {
        Row: {
          barcode: string | null;
          created_at: string;
          customer_id: string;
          description: string | null;
          id: string;
          is_active: boolean;
          name: string;
          qr_code: string;
          reorder_point: number;
          sku: string;
          track_expiry: boolean;
          track_lots: boolean;
          track_serial: boolean;
          unit: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          barcode?: string | null;
          created_at?: string;
          customer_id: string;
          description?: string | null;
          id?: string;
          is_active?: boolean;
          name: string;
          qr_code?: string;
          reorder_point?: number;
          sku: string;
          track_expiry?: boolean;
          track_lots?: boolean;
          track_serial?: boolean;
          unit?: string;
          updated_at?: string;
        };
        Update: {
          barcode?: string | null;
          created_at?: string;
          customer_id?: string;
          description?: string | null;
          id?: string;
          is_active?: boolean;
          name?: string;
          qr_code?: string;
          reorder_point?: number;
          sku?: string;
          track_expiry?: boolean;
          track_lots?: boolean;
          track_serial?: boolean;
          unit?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "products_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["id"];
          },
        ];
      };
      profiles: {
        Row: {
          created_at: string;
          customer_id: string | null;
          full_name: string;
          id: string;
          is_active: boolean;
          must_change_password: boolean;
          role: Database["public"]["Enums"]["app_role"];
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          customer_id?: string | null;
          full_name?: string;
          id: string;
          is_active?: boolean;
          must_change_password?: boolean;
          role: Database["public"]["Enums"]["app_role"];
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          customer_id?: string | null;
          full_name?: string;
          id?: string;
          is_active?: boolean;
          must_change_password?: boolean;
          role?: Database["public"]["Enums"]["app_role"];
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "profiles_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["id"];
          },
        ];
      };
      serial_events: {
        Row: {
          actor_id: string;
          created_at: string;
          event: string;
          from_location_id: string | null;
          id: number;
          movement_id: number | null;
          order_id: string | null;
          serial_id: string;
          to_location_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          actor_id: string;
          created_at?: string;
          event: string;
          from_location_id?: string | null;
          id?: never;
          movement_id?: number | null;
          order_id?: string | null;
          serial_id: string;
          to_location_id?: string | null;
        };
        Update: {
          actor_id?: string;
          created_at?: string;
          event?: string;
          from_location_id?: string | null;
          id?: never;
          movement_id?: number | null;
          order_id?: string | null;
          serial_id?: string;
          to_location_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "serial_events_from_location_id_fkey";
            columns: ["from_location_id"];
            isOneToOne: false;
            referencedRelation: "locations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "serial_events_serial_id_fkey";
            columns: ["serial_id"];
            isOneToOne: false;
            referencedRelation: "serials";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "serial_events_to_location_id_fkey";
            columns: ["to_location_id"];
            isOneToOne: false;
            referencedRelation: "locations";
            referencedColumns: ["id"];
          },
        ];
      };
      serials: {
        Row: {
          created_at: string;
          id: string;
          location_id: string | null;
          lot_id: string | null;
          order_id: string | null;
          product_id: string;
          serial_no: string;
          source: string;
          status: Database["public"]["Enums"]["serial_status"];
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          location_id?: string | null;
          lot_id?: string | null;
          order_id?: string | null;
          product_id: string;
          serial_no: string;
          source: string;
          status: Database["public"]["Enums"]["serial_status"];
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          location_id?: string | null;
          lot_id?: string | null;
          order_id?: string | null;
          product_id?: string;
          serial_no?: string;
          source?: string;
          status?: Database["public"]["Enums"]["serial_status"];
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "serials_location_id_fkey";
            columns: ["location_id"];
            isOneToOne: false;
            referencedRelation: "locations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "serials_lot_id_fkey";
            columns: ["lot_id"];
            isOneToOne: false;
            referencedRelation: "lots";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "serials_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
        ];
      };
      warehouses: {
        Row: {
          address: string | null;
          code: string;
          created_at: string;
          id: string;
          is_active: boolean;
          name: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          address?: string | null;
          code: string;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          name: string;
          updated_at?: string;
        };
        Update: {
          address?: string | null;
          code?: string;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          name?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      app_health: { Args: Record<PropertyKey, never>; Returns: Json };
      import_products: {
        Args: {
          p_customer_id: string;
          p_idempotency_key: string;
          p_rows: Json;
          p_update_existing: boolean;
        };
        Returns: Json;
      };
      log_admin_action: {
        Args: {
          p_action: string;
          p_detail?: Json;
          p_target_id: string;
          p_target_table: string;
        };
        Returns: undefined;
      };
      log_export: {
        Args: { p_params: Json; p_report: string };
        Returns: undefined;
      };
    };
    Enums: {
      app_role: "admin" | "staff" | "customer";
      location_kind: "storage" | "receiving" | "damaged" | "shipping";
      serial_status: "in_stock" | "picked" | "shipped" | "damaged" | "lost";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<
  keyof Database,
  "public"
>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "staff", "customer"],
      location_kind: ["storage", "receiving", "damaged", "shipping"],
      serial_status: ["in_stock", "picked", "shipped", "damaged", "lost"],
    },
  },
} as const;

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
      consumer_access_log: {
        Row: {
          action: string;
          at: string;
          batch_id: string | null;
          consumer_id: string | null;
          customer_id: string;
          id: number;
          reason: string | null;
          row_count: number;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          at?: string;
          batch_id?: string | null;
          consumer_id?: string | null;
          customer_id: string;
          id?: never;
          reason?: string | null;
          row_count?: number;
          user_id?: string;
        };
        Update: {
          action?: string;
          at?: string;
          batch_id?: string | null;
          consumer_id?: string | null;
          customer_id?: string;
          id?: never;
          reason?: string | null;
          row_count?: number;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "consumer_access_log_batch_id_customer_id_fkey";
            columns: ["batch_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "consumer_import_batches";
            referencedColumns: ["id", "customer_id"];
          },
          {
            foreignKeyName: "consumer_access_log_consumer_id_customer_id_fkey";
            columns: ["consumer_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "consumers";
            referencedColumns: ["id", "customer_id"];
          },
          {
            foreignKeyName: "consumer_access_log_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "consumer_access_log_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["customer_id"];
          },
        ];
      };
      consumer_changes: {
        Row: {
          batch_id: string | null;
          changed_at: string;
          changed_by: string;
          consumer_id: string;
          customer_id: string;
          field: string;
          id: number;
          new_value: string | null;
          old_value: string | null;
          reason: string | null;
        };
        ComputedFields: never;
        Insert: {
          batch_id?: string | null;
          changed_at?: string;
          changed_by?: string;
          consumer_id: string;
          customer_id: string;
          field: string;
          id?: never;
          new_value?: string | null;
          old_value?: string | null;
          reason?: string | null;
        };
        Update: {
          batch_id?: string | null;
          changed_at?: string;
          changed_by?: string;
          consumer_id?: string;
          customer_id?: string;
          field?: string;
          id?: never;
          new_value?: string | null;
          old_value?: string | null;
          reason?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "consumer_changes_batch_id_customer_id_fkey";
            columns: ["batch_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "consumer_import_batches";
            referencedColumns: ["id", "customer_id"];
          },
          {
            foreignKeyName: "consumer_changes_consumer_id_customer_id_fkey";
            columns: ["consumer_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "consumers";
            referencedColumns: ["id", "customer_id"];
          },
        ];
      };
      consumer_import_batches: {
        Row: {
          batch_no: string;
          channel: string;
          channel_type: string;
          committed_at: string | null;
          committed_by: string | null;
          created_at: string;
          created_by: string;
          customer_id: string;
          file_name: string | null;
          id: string;
          occurred_at: string;
          rows_duplicate_in_file: number;
          rows_invalid: number;
          rows_new: number;
          rows_review: number;
          rows_skipped: number;
          rows_total: number;
          rows_update: number;
          source_note: string | null;
          status: string;
          tag_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          batch_no: string;
          channel: string;
          channel_type: string;
          committed_at?: string | null;
          committed_by?: string | null;
          created_at?: string;
          created_by?: string;
          customer_id: string;
          file_name?: string | null;
          id?: string;
          occurred_at?: string;
          rows_duplicate_in_file?: number;
          rows_invalid?: number;
          rows_new?: number;
          rows_review?: number;
          rows_skipped?: number;
          rows_total?: number;
          rows_update?: number;
          source_note?: string | null;
          status?: string;
          tag_id?: string | null;
        };
        Update: {
          batch_no?: string;
          channel?: string;
          channel_type?: string;
          committed_at?: string | null;
          committed_by?: string | null;
          created_at?: string;
          created_by?: string;
          customer_id?: string;
          file_name?: string | null;
          id?: string;
          occurred_at?: string;
          rows_duplicate_in_file?: number;
          rows_invalid?: number;
          rows_new?: number;
          rows_review?: number;
          rows_skipped?: number;
          rows_total?: number;
          rows_update?: number;
          source_note?: string | null;
          status?: string;
          tag_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "consumer_import_batches_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "consumer_import_batches_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["customer_id"];
          },
          {
            foreignKeyName: "consumer_import_batches_tag_id_customer_id_fkey";
            columns: ["tag_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "consumer_tags";
            referencedColumns: ["id", "customer_id"];
          },
        ];
      };
      consumer_import_rows: {
        Row: {
          batch_id: string;
          candidate_ids: string[];
          customer_id: string;
          decision: string;
          decision_consumer_id: string | null;
          duplicate_of: number | null;
          email: string | null;
          issues: string[];
          match: string | null;
          matched_consumer_id: string | null;
          name: string | null;
          phone: string | null;
          raw_email: string | null;
          raw_name: string | null;
          raw_phone: string | null;
          result_consumer_id: string | null;
          row_no: number;
        };
        ComputedFields: never;
        Insert: {
          batch_id: string;
          candidate_ids?: string[];
          customer_id: string;
          decision?: string;
          decision_consumer_id?: string | null;
          duplicate_of?: number | null;
          email?: string | null;
          issues?: string[];
          match?: string | null;
          matched_consumer_id?: string | null;
          name?: string | null;
          phone?: string | null;
          raw_email?: string | null;
          raw_name?: string | null;
          raw_phone?: string | null;
          result_consumer_id?: string | null;
          row_no: number;
        };
        Update: {
          batch_id?: string;
          candidate_ids?: string[];
          customer_id?: string;
          decision?: string;
          decision_consumer_id?: string | null;
          duplicate_of?: number | null;
          email?: string | null;
          issues?: string[];
          match?: string | null;
          matched_consumer_id?: string | null;
          name?: string | null;
          phone?: string | null;
          raw_email?: string | null;
          raw_name?: string | null;
          raw_phone?: string | null;
          result_consumer_id?: string | null;
          row_no?: number;
        };
        Relationships: [
          {
            foreignKeyName: "consumer_import_rows_batch_id_customer_id_fkey";
            columns: ["batch_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "consumer_import_batches";
            referencedColumns: ["id", "customer_id"];
          },
          {
            foreignKeyName: "consumer_import_rows_decision_consumer_id_customer_id_fkey";
            columns: ["decision_consumer_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "consumers";
            referencedColumns: ["id", "customer_id"];
          },
          {
            foreignKeyName: "consumer_import_rows_matched_consumer_id_customer_id_fkey";
            columns: ["matched_consumer_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "consumers";
            referencedColumns: ["id", "customer_id"];
          },
          {
            foreignKeyName: "consumer_import_rows_result_consumer_id_customer_id_fkey";
            columns: ["result_consumer_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "consumers";
            referencedColumns: ["id", "customer_id"];
          },
        ];
      };
      consumer_tag_links: {
        Row: {
          batch_id: string | null;
          consumer_id: string;
          customer_id: string;
          tag_id: string;
          tagged_at: string;
        };
        ComputedFields: never;
        Insert: {
          batch_id?: string | null;
          consumer_id: string;
          customer_id: string;
          tag_id: string;
          tagged_at?: string;
        };
        Update: {
          batch_id?: string | null;
          consumer_id?: string;
          customer_id?: string;
          tag_id?: string;
          tagged_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "consumer_tag_links_batch_id_customer_id_fkey";
            columns: ["batch_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "consumer_import_batches";
            referencedColumns: ["id", "customer_id"];
          },
          {
            foreignKeyName: "consumer_tag_links_consumer_id_customer_id_fkey";
            columns: ["consumer_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "consumers";
            referencedColumns: ["id", "customer_id"];
          },
          {
            foreignKeyName: "consumer_tag_links_tag_id_customer_id_fkey";
            columns: ["tag_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "consumer_tags";
            referencedColumns: ["id", "customer_id"];
          },
        ];
      };
      consumer_tags: {
        Row: {
          created_at: string;
          customer_id: string;
          ends_on: string | null;
          id: string;
          kind: string;
          name: string;
          starts_on: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          customer_id: string;
          ends_on?: string | null;
          id?: string;
          kind: string;
          name: string;
          starts_on?: string | null;
        };
        Update: {
          created_at?: string;
          customer_id?: string;
          ends_on?: string | null;
          id?: string;
          kind?: string;
          name?: string;
          starts_on?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "consumer_tags_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "consumer_tags_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["customer_id"];
          },
        ];
      };
      consumer_touches: {
        Row: {
          batch_id: string | null;
          changed_fields: string[];
          channel: string;
          channel_type: string;
          consumer_id: string;
          customer_id: string;
          id: number;
          occurred_at: string;
          result: string;
          tag_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          batch_id?: string | null;
          changed_fields?: string[];
          channel: string;
          channel_type: string;
          consumer_id: string;
          customer_id: string;
          id?: never;
          occurred_at?: string;
          result: string;
          tag_id?: string | null;
        };
        Update: {
          batch_id?: string | null;
          changed_fields?: string[];
          channel?: string;
          channel_type?: string;
          consumer_id?: string;
          customer_id?: string;
          id?: never;
          occurred_at?: string;
          result?: string;
          tag_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "consumer_touches_batch_id_customer_id_fkey";
            columns: ["batch_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "consumer_import_batches";
            referencedColumns: ["id", "customer_id"];
          },
          {
            foreignKeyName: "consumer_touches_consumer_id_customer_id_fkey";
            columns: ["consumer_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "consumers";
            referencedColumns: ["id", "customer_id"];
          },
          {
            foreignKeyName: "consumer_touches_tag_id_customer_id_fkey";
            columns: ["tag_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "consumer_tags";
            referencedColumns: ["id", "customer_id"];
          },
        ];
      };
      consumers: {
        Row: {
          created_at: string;
          created_batch_id: string | null;
          customer_id: string;
          email: string | null;
          erased_at: string | null;
          first_channel: string;
          first_channel_type: string;
          first_tag_id: string | null;
          full_name: string | null;
          id: string;
          member_no: string;
          merged_into: string | null;
          name_match_pairs: number[] | null;
          phone: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_batch_id?: string | null;
          customer_id: string;
          email?: string | null;
          erased_at?: string | null;
          first_channel: string;
          first_channel_type: string;
          first_tag_id?: string | null;
          full_name?: string | null;
          id?: string;
          member_no: string;
          merged_into?: string | null;
          name_match_pairs?: never;
          phone?: string | null;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          created_batch_id?: string | null;
          customer_id?: string;
          email?: string | null;
          erased_at?: string | null;
          first_channel?: string;
          first_channel_type?: string;
          first_tag_id?: string | null;
          full_name?: string | null;
          id?: string;
          member_no?: string;
          merged_into?: string | null;
          name_match_pairs?: never;
          phone?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "consumers_created_batch_id_customer_id_fkey";
            columns: ["created_batch_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "consumer_import_batches";
            referencedColumns: ["id", "customer_id"];
          },
          {
            foreignKeyName: "consumers_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "consumers_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["customer_id"];
          },
          {
            foreignKeyName: "consumers_first_tag_id_customer_id_fkey";
            columns: ["first_tag_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "consumer_tags";
            referencedColumns: ["id", "customer_id"];
          },
          {
            foreignKeyName: "consumers_merged_into_customer_id_fkey";
            columns: ["merged_into", "customer_id"];
            isOneToOne: false;
            referencedRelation: "consumers";
            referencedColumns: ["id", "customer_id"];
          },
        ];
      };
      cost_pools: {
        Row: {
          avg_unit_cost: number | null;
          id: string;
          lot_id: string | null;
          product_id: string;
          qty: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          avg_unit_cost?: number | null;
          id?: string;
          lot_id?: string | null;
          product_id: string;
          qty?: number;
          updated_at?: string;
        };
        Update: {
          avg_unit_cost?: number | null;
          id?: string;
          lot_id?: string | null;
          product_id?: string;
          qty?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "cost_pools_lot_id_fkey";
            columns: ["lot_id"];
            isOneToOne: false;
            referencedRelation: "lots";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "cost_pools_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "cost_pools_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "v_product_stock_summary";
            referencedColumns: ["product_id"];
          },
          {
            foreignKeyName: "cost_pools_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["product_id"];
          },
        ];
      };
      cost_revaluations: {
        Row: {
          actor_id: string;
          created_at: string;
          id: string;
          lot_id: string | null;
          new_avg: number;
          old_avg: number | null;
          product_id: string;
          qty_at_time: number;
          reason: string;
          value_change: number;
        };
        ComputedFields: never;
        Insert: {
          actor_id: string;
          created_at?: string;
          id?: string;
          lot_id?: string | null;
          new_avg: number;
          old_avg?: number | null;
          product_id: string;
          qty_at_time: number;
          reason: string;
          value_change: number;
        };
        Update: {
          actor_id?: string;
          created_at?: string;
          id?: string;
          lot_id?: string | null;
          new_avg?: number;
          old_avg?: number | null;
          product_id?: string;
          qty_at_time?: number;
          reason?: string;
          value_change?: number;
        };
        Relationships: [
          {
            foreignKeyName: "cost_revaluations_lot_id_fkey";
            columns: ["lot_id"];
            isOneToOne: false;
            referencedRelation: "lots";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "cost_revaluations_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "cost_revaluations_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "v_product_stock_summary";
            referencedColumns: ["product_id"];
          },
          {
            foreignKeyName: "cost_revaluations_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["product_id"];
          },
        ];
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
      inbound_receipt_expected: {
        Row: {
          expected_qty: number;
          expiry_date: string | null;
          id: string;
          lot_no: string | null;
          product_id: string;
          receipt_id: string;
          unit_cost: number | null;
        };
        ComputedFields: never;
        Insert: {
          expected_qty: number;
          expiry_date?: string | null;
          id?: string;
          lot_no?: string | null;
          product_id: string;
          receipt_id: string;
          unit_cost?: number | null;
        };
        Update: {
          expected_qty?: number;
          expiry_date?: string | null;
          id?: string;
          lot_no?: string | null;
          product_id?: string;
          receipt_id?: string;
          unit_cost?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "inbound_receipt_expected_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "inbound_receipt_expected_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "v_product_stock_summary";
            referencedColumns: ["product_id"];
          },
          {
            foreignKeyName: "inbound_receipt_expected_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["product_id"];
          },
          {
            foreignKeyName: "inbound_receipt_expected_receipt_id_fkey";
            columns: ["receipt_id"];
            isOneToOne: false;
            referencedRelation: "inbound_receipts";
            referencedColumns: ["id"];
          },
        ];
      };
      inbound_receipts: {
        Row: {
          activity_ref: string | null;
          closed_at: string | null;
          closed_by: string | null;
          created_at: string;
          created_by: string;
          customer_id: string;
          discrepancy_note: string | null;
          id: string;
          kind: string;
          note: string | null;
          receipt_no: string;
          received_date: string;
          status: string;
          supplier_invoice_no: string | null;
          warehouse_id: string;
        };
        ComputedFields: never;
        Insert: {
          activity_ref?: string | null;
          closed_at?: string | null;
          closed_by?: string | null;
          created_at?: string;
          created_by: string;
          customer_id: string;
          discrepancy_note?: string | null;
          id?: string;
          kind?: string;
          note?: string | null;
          receipt_no: string;
          received_date?: string;
          status?: string;
          supplier_invoice_no?: string | null;
          warehouse_id: string;
        };
        Update: {
          activity_ref?: string | null;
          closed_at?: string | null;
          closed_by?: string | null;
          created_at?: string;
          created_by?: string;
          customer_id?: string;
          discrepancy_note?: string | null;
          id?: string;
          kind?: string;
          note?: string | null;
          receipt_no?: string;
          received_date?: string;
          status?: string;
          supplier_invoice_no?: string | null;
          warehouse_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "inbound_receipts_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "inbound_receipts_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["customer_id"];
          },
          {
            foreignKeyName: "inbound_receipts_warehouse_id_fkey";
            columns: ["warehouse_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["warehouse_id"];
          },
          {
            foreignKeyName: "inbound_receipts_warehouse_id_fkey";
            columns: ["warehouse_id"];
            isOneToOne: false;
            referencedRelation: "warehouses";
            referencedColumns: ["id"];
          },
        ];
      };
      invoice_adjustments: {
        Row: {
          created_at: string;
          created_by: string;
          description_th: string;
          id: string;
          invoice_id: string;
          quantity: number;
          reason: string;
          unit_price: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by: string;
          description_th: string;
          id?: string;
          invoice_id: string;
          quantity: number;
          reason: string;
          unit_price: number;
        };
        Update: {
          created_at?: string;
          created_by?: string;
          description_th?: string;
          id?: string;
          invoice_id?: string;
          quantity?: number;
          reason?: string;
          unit_price?: number;
        };
        Relationships: [
          {
            foreignKeyName: "invoice_adjustments_invoice_id_fkey";
            columns: ["invoice_id"];
            isOneToOne: false;
            referencedRelation: "invoices";
            referencedColumns: ["id"];
          },
        ];
      };
      invoice_lines: {
        Row: {
          adjustment_id: string | null;
          amount: number;
          description_th: string;
          detail: NonNullable<Json>;
          id: string;
          invoice_id: string;
          line_type: string;
          quantity: number;
          sort_order: number;
          unit_price: number;
          unit_th: string;
        };
        ComputedFields: never;
        Insert: {
          adjustment_id?: string | null;
          amount: number;
          description_th: string;
          detail?: NonNullable<Json>;
          id?: string;
          invoice_id: string;
          line_type: string;
          quantity: number;
          sort_order: number;
          unit_price: number;
          unit_th?: string;
        };
        Update: {
          adjustment_id?: string | null;
          amount?: number;
          description_th?: string;
          detail?: NonNullable<Json>;
          id?: string;
          invoice_id?: string;
          line_type?: string;
          quantity?: number;
          sort_order?: number;
          unit_price?: number;
          unit_th?: string;
        };
        Relationships: [
          {
            foreignKeyName: "invoice_lines_adjustment_id_fkey";
            columns: ["adjustment_id"];
            isOneToOne: false;
            referencedRelation: "invoice_adjustments";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "invoice_lines_invoice_id_fkey";
            columns: ["invoice_id"];
            isOneToOne: false;
            referencedRelation: "invoices";
            referencedColumns: ["id"];
          },
        ];
      };
      invoices: {
        Row: {
          buyer_profile: NonNullable<Json>;
          customer_id: string;
          finalized_at: string | null;
          finalized_by: string | null;
          generated_at: string;
          generated_by: string;
          id: string;
          invoice_no: string | null;
          is_preview: boolean;
          period_month: string;
          seller_profile: NonNullable<Json>;
          status: string;
          subtotal: number;
          total: number;
          vat_amount: number;
          vat_rate: number;
          void_reason: string | null;
          voided_at: string | null;
          voided_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          buyer_profile?: NonNullable<Json>;
          customer_id: string;
          finalized_at?: string | null;
          finalized_by?: string | null;
          generated_at?: string;
          generated_by: string;
          id?: string;
          invoice_no?: string | null;
          is_preview?: boolean;
          period_month: string;
          seller_profile?: NonNullable<Json>;
          status?: string;
          subtotal?: number;
          total?: number;
          vat_amount?: number;
          vat_rate: number;
          void_reason?: string | null;
          voided_at?: string | null;
          voided_by?: string | null;
        };
        Update: {
          buyer_profile?: NonNullable<Json>;
          customer_id?: string;
          finalized_at?: string | null;
          finalized_by?: string | null;
          generated_at?: string;
          generated_by?: string;
          id?: string;
          invoice_no?: string | null;
          is_preview?: boolean;
          period_month?: string;
          seller_profile?: NonNullable<Json>;
          status?: string;
          subtotal?: number;
          total?: number;
          vat_amount?: number;
          vat_rate?: number;
          void_reason?: string | null;
          voided_at?: string | null;
          voided_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "invoices_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "invoices_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["customer_id"];
          },
        ];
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
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["warehouse_id"];
          },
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
          {
            foreignKeyName: "lots_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "v_product_stock_summary";
            referencedColumns: ["product_id"];
          },
          {
            foreignKeyName: "lots_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["product_id"];
          },
        ];
      };
      notification_reads: {
        Row: {
          notification_id: string;
          read_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          notification_id: string;
          read_at?: string;
          user_id: string;
        };
        Update: {
          notification_id?: string;
          read_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "notification_reads_notification_id_fkey";
            columns: ["notification_id"];
            isOneToOne: false;
            referencedRelation: "notifications";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "notification_reads_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      notifications: {
        Row: {
          audience: string;
          body: string;
          created_at: string;
          customer_id: string | null;
          id: string;
          payload: NonNullable<Json>;
          title: string;
          type: string;
        };
        ComputedFields: never;
        Insert: {
          audience: string;
          body: string;
          created_at?: string;
          customer_id?: string | null;
          id?: string;
          payload?: NonNullable<Json>;
          title: string;
          type: string;
        };
        Update: {
          audience?: string;
          body?: string;
          created_at?: string;
          customer_id?: string | null;
          id?: string;
          payload?: NonNullable<Json>;
          title?: string;
          type?: string;
        };
        Relationships: [
          {
            foreignKeyName: "notifications_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "notifications_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["customer_id"];
          },
        ];
      };
      order_items: {
        Row: {
          id: string;
          order_id: string;
          picked_qty: number;
          product_id: string;
          qty: number;
          returned_qty: number;
          unit_price: number | null;
        };
        ComputedFields: never;
        Insert: {
          id?: string;
          order_id: string;
          picked_qty?: number;
          product_id: string;
          qty: number;
          returned_qty?: number;
          unit_price?: number | null;
        };
        Update: {
          id?: string;
          order_id?: string;
          picked_qty?: number;
          product_id?: string;
          qty?: number;
          returned_qty?: number;
          unit_price?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "order_items_order_id_fkey";
            columns: ["order_id"];
            isOneToOne: false;
            referencedRelation: "orders";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "order_items_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "order_items_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "v_product_stock_summary";
            referencedColumns: ["product_id"];
          },
          {
            foreignKeyName: "order_items_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["product_id"];
          },
        ];
      };
      order_pick_serials: {
        Row: {
          order_pick_id: string;
          serial_id: string;
        };
        ComputedFields: never;
        Insert: {
          order_pick_id: string;
          serial_id: string;
        };
        Update: {
          order_pick_id?: string;
          serial_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "order_pick_serials_order_pick_id_fkey";
            columns: ["order_pick_id"];
            isOneToOne: false;
            referencedRelation: "order_picks";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "order_pick_serials_serial_id_fkey";
            columns: ["serial_id"];
            isOneToOne: false;
            referencedRelation: "serials";
            referencedColumns: ["id"];
          },
        ];
      };
      order_picks: {
        Row: {
          id: string;
          location_id: string;
          lot_id: string | null;
          movement_id: number;
          order_item_id: string;
          override_reason: string | null;
          picked_at: string;
          picked_by: string;
          qty: number;
          reversed: boolean;
          reversed_at: string | null;
          reversed_by: string | null;
          unpick_movement_id: number | null;
        };
        ComputedFields: never;
        Insert: {
          id?: string;
          location_id: string;
          lot_id?: string | null;
          movement_id: number;
          order_item_id: string;
          override_reason?: string | null;
          picked_at?: string;
          picked_by: string;
          qty: number;
          reversed?: boolean;
          reversed_at?: string | null;
          reversed_by?: string | null;
          unpick_movement_id?: number | null;
        };
        Update: {
          id?: string;
          location_id?: string;
          lot_id?: string | null;
          movement_id?: number;
          order_item_id?: string;
          override_reason?: string | null;
          picked_at?: string;
          picked_by?: string;
          qty?: number;
          reversed?: boolean;
          reversed_at?: string | null;
          reversed_by?: string | null;
          unpick_movement_id?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "order_picks_location_id_fkey";
            columns: ["location_id"];
            isOneToOne: false;
            referencedRelation: "locations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "order_picks_location_id_fkey";
            columns: ["location_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["location_id"];
          },
          {
            foreignKeyName: "order_picks_lot_id_fkey";
            columns: ["lot_id"];
            isOneToOne: false;
            referencedRelation: "lots";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "order_picks_movement_id_fkey";
            columns: ["movement_id"];
            isOneToOne: false;
            referencedRelation: "stock_movements";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "order_picks_order_item_id_fkey";
            columns: ["order_item_id"];
            isOneToOne: false;
            referencedRelation: "order_items";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "order_picks_unpick_movement_id_fkey";
            columns: ["unpick_movement_id"];
            isOneToOne: false;
            referencedRelation: "stock_movements";
            referencedColumns: ["id"];
          },
        ];
      };
      orders: {
        Row: {
          cancel_reason: string | null;
          cancelled_at: string | null;
          cancelled_by: string | null;
          carrier: string | null;
          carrier_other: string | null;
          carrier_tracking_no: string | null;
          created_at: string;
          created_by: string;
          customer_id: string;
          id: string;
          note: string | null;
          order_no: string;
          packed_at: string | null;
          packed_by: string | null;
          picking_started_at: string | null;
          qr_code: string;
          recipient_address: string;
          recipient_name: string;
          recipient_phone: string | null;
          recipient_postcode: string | null;
          returned_qty: number;
          shipped_at: string | null;
          shipped_by: string | null;
          sla_due_at: string;
          status: Database["public"]["Enums"]["order_status"];
          tracking_code: string;
          updated_at: string;
          warehouse_id: string;
        };
        ComputedFields: never;
        Insert: {
          cancel_reason?: string | null;
          cancelled_at?: string | null;
          cancelled_by?: string | null;
          carrier?: string | null;
          carrier_other?: string | null;
          carrier_tracking_no?: string | null;
          created_at?: string;
          created_by: string;
          customer_id: string;
          id?: string;
          note?: string | null;
          order_no: string;
          packed_at?: string | null;
          packed_by?: string | null;
          picking_started_at?: string | null;
          qr_code?: string;
          recipient_address: string;
          recipient_name: string;
          recipient_phone?: string | null;
          recipient_postcode?: string | null;
          returned_qty?: number;
          shipped_at?: string | null;
          shipped_by?: string | null;
          sla_due_at: string;
          status?: Database["public"]["Enums"]["order_status"];
          tracking_code?: string;
          updated_at?: string;
          warehouse_id: string;
        };
        Update: {
          cancel_reason?: string | null;
          cancelled_at?: string | null;
          cancelled_by?: string | null;
          carrier?: string | null;
          carrier_other?: string | null;
          carrier_tracking_no?: string | null;
          created_at?: string;
          created_by?: string;
          customer_id?: string;
          id?: string;
          note?: string | null;
          order_no?: string;
          packed_at?: string | null;
          packed_by?: string | null;
          picking_started_at?: string | null;
          qr_code?: string;
          recipient_address?: string;
          recipient_name?: string;
          recipient_phone?: string | null;
          recipient_postcode?: string | null;
          returned_qty?: number;
          shipped_at?: string | null;
          shipped_by?: string | null;
          sla_due_at?: string;
          status?: Database["public"]["Enums"]["order_status"];
          tracking_code?: string;
          updated_at?: string;
          warehouse_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "orders_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "orders_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["customer_id"];
          },
          {
            foreignKeyName: "orders_warehouse_id_fkey";
            columns: ["warehouse_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["warehouse_id"];
          },
          {
            foreignKeyName: "orders_warehouse_id_fkey";
            columns: ["warehouse_id"];
            isOneToOne: false;
            referencedRelation: "warehouses";
            referencedColumns: ["id"];
          },
        ];
      };
      outbound_issues: {
        Row: {
          activity_ref: string | null;
          carrier: string | null;
          carrier_tracking_no: string | null;
          closed_at: string | null;
          closed_by: string | null;
          created_at: string;
          created_by: string;
          customer_id: string;
          delivered_at: string | null;
          delivered_date: string | null;
          delivery_doc_no: string | null;
          delivery_status: string;
          id: string;
          issue_no: string;
          note: string | null;
          recipient_address: string | null;
          recipient_name: string | null;
          recipient_phone: string | null;
          recipient_postcode: string | null;
          ship_to: string | null;
          status: string;
          status_changed_at: string | null;
          status_changed_by: string | null;
          status_note: string | null;
          warehouse_id: string;
        };
        ComputedFields: never;
        Insert: {
          activity_ref?: string | null;
          carrier?: string | null;
          carrier_tracking_no?: string | null;
          closed_at?: string | null;
          closed_by?: string | null;
          created_at?: string;
          created_by: string;
          customer_id: string;
          delivered_at?: string | null;
          delivered_date?: string | null;
          delivery_doc_no?: string | null;
          delivery_status?: string;
          id?: string;
          issue_no: string;
          note?: string | null;
          recipient_address?: string | null;
          recipient_name?: string | null;
          recipient_phone?: string | null;
          recipient_postcode?: string | null;
          ship_to?: string | null;
          status?: string;
          status_changed_at?: string | null;
          status_changed_by?: string | null;
          status_note?: string | null;
          warehouse_id: string;
        };
        Update: {
          activity_ref?: string | null;
          carrier?: string | null;
          carrier_tracking_no?: string | null;
          closed_at?: string | null;
          closed_by?: string | null;
          created_at?: string;
          created_by?: string;
          customer_id?: string;
          delivered_at?: string | null;
          delivered_date?: string | null;
          delivery_doc_no?: string | null;
          delivery_status?: string;
          id?: string;
          issue_no?: string;
          note?: string | null;
          recipient_address?: string | null;
          recipient_name?: string | null;
          recipient_phone?: string | null;
          recipient_postcode?: string | null;
          ship_to?: string | null;
          status?: string;
          status_changed_at?: string | null;
          status_changed_by?: string | null;
          status_note?: string | null;
          warehouse_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "outbound_issues_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "outbound_issues_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["customer_id"];
          },
          {
            foreignKeyName: "outbound_issues_warehouse_id_fkey";
            columns: ["warehouse_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["warehouse_id"];
          },
          {
            foreignKeyName: "outbound_issues_warehouse_id_fkey";
            columns: ["warehouse_id"];
            isOneToOne: false;
            referencedRelation: "warehouses";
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
          {
            foreignKeyName: "product_uoms_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "v_product_stock_summary";
            referencedColumns: ["product_id"];
          },
          {
            foreignKeyName: "product_uoms_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["product_id"];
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
          image_key: string | null;
          is_active: boolean;
          name: string;
          qr_code: string;
          reorder_point: number;
          selling_price: number | null;
          sku: string;
          standard_cost: number | null;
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
          image_key?: string | null;
          is_active?: boolean;
          name: string;
          qr_code?: string;
          reorder_point?: number;
          selling_price?: number | null;
          sku: string;
          standard_cost?: number | null;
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
          image_key?: string | null;
          is_active?: boolean;
          name?: string;
          qr_code?: string;
          reorder_point?: number;
          selling_price?: number | null;
          sku?: string;
          standard_cost?: number | null;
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
          {
            foreignKeyName: "products_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["customer_id"];
          },
        ];
      };
      profiles: {
        Row: {
          consumer_access: boolean;
          created_at: string;
          customer_id: string | null;
          full_name: string;
          id: string;
          is_active: boolean;
          is_demo: boolean;
          must_change_password: boolean;
          role: Database["public"]["Enums"]["app_role"];
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          consumer_access?: boolean;
          created_at?: string;
          customer_id?: string | null;
          full_name?: string;
          id: string;
          is_active?: boolean;
          is_demo?: boolean;
          must_change_password?: boolean;
          role: Database["public"]["Enums"]["app_role"];
          updated_at?: string;
        };
        Update: {
          consumer_access?: boolean;
          created_at?: string;
          customer_id?: string | null;
          full_name?: string;
          id?: string;
          is_active?: boolean;
          is_demo?: boolean;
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
          {
            foreignKeyName: "profiles_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["customer_id"];
          },
        ];
      };
      rate_card_lines: {
        Row: {
          activity: string;
          rate_card_id: string;
          unit_price: number;
        };
        ComputedFields: never;
        Insert: {
          activity: string;
          rate_card_id: string;
          unit_price: number;
        };
        Update: {
          activity?: string;
          rate_card_id?: string;
          unit_price?: number;
        };
        Relationships: [
          {
            foreignKeyName: "rate_card_lines_rate_card_id_fkey";
            columns: ["rate_card_id"];
            isOneToOne: false;
            referencedRelation: "rate_cards";
            referencedColumns: ["id"];
          },
        ];
      };
      rate_cards: {
        Row: {
          created_at: string;
          created_by: string | null;
          customer_id: string;
          effective_from: string;
          id: string;
          is_sample: boolean;
          note: string | null;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          customer_id: string;
          effective_from: string;
          id?: string;
          is_sample?: boolean;
          note?: string | null;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          customer_id?: string;
          effective_from?: string;
          id?: string;
          is_sample?: boolean;
          note?: string | null;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "rate_cards_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "rate_cards_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["customer_id"];
          },
        ];
      };
      rate_limits: {
        Row: {
          bucket: string;
          count: number;
          window_start: string;
        };
        ComputedFields: never;
        Insert: {
          bucket: string;
          count?: number;
          window_start: string;
        };
        Update: {
          bucket?: string;
          count?: number;
          window_start?: string;
        };
        Relationships: [];
      };
      return_items: {
        Row: {
          condition: string;
          id: string;
          location_id: string;
          lot_id: string | null;
          movement_id: number;
          product_id: string;
          qty: number;
          return_id: string;
          unit_price: number | null;
        };
        ComputedFields: never;
        Insert: {
          condition: string;
          id?: string;
          location_id: string;
          lot_id?: string | null;
          movement_id: number;
          product_id: string;
          qty: number;
          return_id: string;
          unit_price?: number | null;
        };
        Update: {
          condition?: string;
          id?: string;
          location_id?: string;
          lot_id?: string | null;
          movement_id?: number;
          product_id?: string;
          qty?: number;
          return_id?: string;
          unit_price?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "return_items_location_id_fkey";
            columns: ["location_id"];
            isOneToOne: false;
            referencedRelation: "locations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "return_items_location_id_fkey";
            columns: ["location_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["location_id"];
          },
          {
            foreignKeyName: "return_items_lot_id_fkey";
            columns: ["lot_id"];
            isOneToOne: false;
            referencedRelation: "lots";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "return_items_movement_id_fkey";
            columns: ["movement_id"];
            isOneToOne: false;
            referencedRelation: "stock_movements";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "return_items_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "return_items_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "v_product_stock_summary";
            referencedColumns: ["product_id"];
          },
          {
            foreignKeyName: "return_items_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["product_id"];
          },
          {
            foreignKeyName: "return_items_return_id_fkey";
            columns: ["return_id"];
            isOneToOne: false;
            referencedRelation: "returns";
            referencedColumns: ["id"];
          },
        ];
      };
      returns: {
        Row: {
          carrier_tracking_no: string | null;
          customer_id: string;
          id: string;
          note: string | null;
          order_id: string | null;
          reason: string;
          received_at: string;
          received_by: string;
          return_no: string;
          warehouse_id: string;
        };
        ComputedFields: never;
        Insert: {
          carrier_tracking_no?: string | null;
          customer_id: string;
          id?: string;
          note?: string | null;
          order_id?: string | null;
          reason: string;
          received_at?: string;
          received_by: string;
          return_no: string;
          warehouse_id: string;
        };
        Update: {
          carrier_tracking_no?: string | null;
          customer_id?: string;
          id?: string;
          note?: string | null;
          order_id?: string | null;
          reason?: string;
          received_at?: string;
          received_by?: string;
          return_no?: string;
          warehouse_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "returns_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "returns_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["customer_id"];
          },
          {
            foreignKeyName: "returns_order_id_fkey";
            columns: ["order_id"];
            isOneToOne: false;
            referencedRelation: "orders";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "returns_warehouse_id_fkey";
            columns: ["warehouse_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["warehouse_id"];
          },
          {
            foreignKeyName: "returns_warehouse_id_fkey";
            columns: ["warehouse_id"];
            isOneToOne: false;
            referencedRelation: "warehouses";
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
            foreignKeyName: "serial_events_from_location_id_fkey";
            columns: ["from_location_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["location_id"];
          },
          {
            foreignKeyName: "serial_events_order_id_fkey";
            columns: ["order_id"];
            isOneToOne: false;
            referencedRelation: "orders";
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
          {
            foreignKeyName: "serial_events_to_location_id_fkey";
            columns: ["to_location_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["location_id"];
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
            foreignKeyName: "serials_location_id_fkey";
            columns: ["location_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["location_id"];
          },
          {
            foreignKeyName: "serials_lot_id_fkey";
            columns: ["lot_id"];
            isOneToOne: false;
            referencedRelation: "lots";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "serials_order_id_fkey";
            columns: ["order_id"];
            isOneToOne: false;
            referencedRelation: "orders";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "serials_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "serials_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "v_product_stock_summary";
            referencedColumns: ["product_id"];
          },
          {
            foreignKeyName: "serials_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["product_id"];
          },
        ];
      };
      shipment_events: {
        Row: {
          carrier: string | null;
          code: string;
          created_at: string;
          created_by: string | null;
          customer_id: string;
          id: string;
          issue_id: string;
          location: string | null;
          message: string | null;
          occurred_at: string;
          raw: Json | null;
          source: string;
        };
        ComputedFields: never;
        Insert: {
          carrier?: string | null;
          code: string;
          created_at?: string;
          created_by?: string | null;
          customer_id: string;
          id?: string;
          issue_id: string;
          location?: string | null;
          message?: string | null;
          occurred_at: string;
          raw?: Json | null;
          source: string;
        };
        Update: {
          carrier?: string | null;
          code?: string;
          created_at?: string;
          created_by?: string | null;
          customer_id?: string;
          id?: string;
          issue_id?: string;
          location?: string | null;
          message?: string | null;
          occurred_at?: string;
          raw?: Json | null;
          source?: string;
        };
        Relationships: [
          {
            foreignKeyName: "shipment_events_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "shipment_events_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["customer_id"];
          },
          {
            foreignKeyName: "shipment_events_issue_id_fkey";
            columns: ["issue_id"];
            isOneToOne: false;
            referencedRelation: "outbound_issues";
            referencedColumns: ["id"];
          },
        ];
      };
      shipment_proofs: {
        Row: {
          content_type: string;
          created_at: string;
          created_by: string;
          customer_id: string;
          file_key: string;
          id: string;
          issue_id: string;
          note: string | null;
          size_bytes: number;
        };
        ComputedFields: never;
        Insert: {
          content_type: string;
          created_at?: string;
          created_by?: string;
          customer_id: string;
          file_key: string;
          id?: string;
          issue_id: string;
          note?: string | null;
          size_bytes: number;
        };
        Update: {
          content_type?: string;
          created_at?: string;
          created_by?: string;
          customer_id?: string;
          file_key?: string;
          id?: string;
          issue_id?: string;
          note?: string | null;
          size_bytes?: number;
        };
        Relationships: [
          {
            foreignKeyName: "shipment_proofs_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "shipment_proofs_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["customer_id"];
          },
          {
            foreignKeyName: "shipment_proofs_issue_id_fkey";
            columns: ["issue_id"];
            isOneToOne: false;
            referencedRelation: "outbound_issues";
            referencedColumns: ["id"];
          },
        ];
      };
      stock_count_lines: {
        Row: {
          applied_delta: number | null;
          count_id: string;
          counted_at: string;
          counted_by: string;
          counted_qty: number;
          id: string;
          location_id: string;
          lot_id: string | null;
          movement_id: number | null;
          product_id: string;
          recount_of: string | null;
          superseded: boolean;
          superseded_at: string | null;
          system_qty_at_count: number;
          zero_confirmed: boolean;
        };
        ComputedFields: never;
        Insert: {
          applied_delta?: number | null;
          count_id: string;
          counted_at?: string;
          counted_by: string;
          counted_qty: number;
          id?: string;
          location_id: string;
          lot_id?: string | null;
          movement_id?: number | null;
          product_id: string;
          recount_of?: string | null;
          superseded?: boolean;
          superseded_at?: string | null;
          system_qty_at_count: number;
          zero_confirmed?: boolean;
        };
        Update: {
          applied_delta?: number | null;
          count_id?: string;
          counted_at?: string;
          counted_by?: string;
          counted_qty?: number;
          id?: string;
          location_id?: string;
          lot_id?: string | null;
          movement_id?: number | null;
          product_id?: string;
          recount_of?: string | null;
          superseded?: boolean;
          superseded_at?: string | null;
          system_qty_at_count?: number;
          zero_confirmed?: boolean;
        };
        Relationships: [
          {
            foreignKeyName: "stock_count_lines_count_id_fkey";
            columns: ["count_id"];
            isOneToOne: false;
            referencedRelation: "stock_counts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_count_lines_location_id_fkey";
            columns: ["location_id"];
            isOneToOne: false;
            referencedRelation: "locations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_count_lines_location_id_fkey";
            columns: ["location_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["location_id"];
          },
          {
            foreignKeyName: "stock_count_lines_lot_id_fkey";
            columns: ["lot_id"];
            isOneToOne: false;
            referencedRelation: "lots";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_count_lines_movement_id_fkey";
            columns: ["movement_id"];
            isOneToOne: false;
            referencedRelation: "stock_movements";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_count_lines_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_count_lines_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "v_product_stock_summary";
            referencedColumns: ["product_id"];
          },
          {
            foreignKeyName: "stock_count_lines_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["product_id"];
          },
          {
            foreignKeyName: "stock_count_lines_recount_of_fkey";
            columns: ["recount_of"];
            isOneToOne: false;
            referencedRelation: "stock_count_lines";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_count_lines_recount_of_fkey";
            columns: ["recount_of"];
            isOneToOne: false;
            referencedRelation: "v_stock_count_lines";
            referencedColumns: ["id"];
          },
        ];
      };
      stock_count_locations: {
        Row: {
          count_id: string;
          location_id: string;
        };
        ComputedFields: never;
        Insert: {
          count_id: string;
          location_id: string;
        };
        Update: {
          count_id?: string;
          location_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "stock_count_locations_count_id_fkey";
            columns: ["count_id"];
            isOneToOne: false;
            referencedRelation: "stock_counts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_count_locations_location_id_fkey";
            columns: ["location_id"];
            isOneToOne: false;
            referencedRelation: "locations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_count_locations_location_id_fkey";
            columns: ["location_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["location_id"];
          },
        ];
      };
      stock_counts: {
        Row: {
          approved_at: string | null;
          approved_by: string | null;
          blind: boolean;
          cancel_reason: string | null;
          cancelled_at: string | null;
          cancelled_by: string | null;
          count_no: string;
          created_at: string;
          created_by: string;
          id: string;
          note: string | null;
          product_ids: string[] | null;
          scope: NonNullable<Json>;
          status: string;
          submitted_at: string | null;
          submitted_by: string | null;
          warehouse_id: string;
        };
        ComputedFields: never;
        Insert: {
          approved_at?: string | null;
          approved_by?: string | null;
          blind?: boolean;
          cancel_reason?: string | null;
          cancelled_at?: string | null;
          cancelled_by?: string | null;
          count_no: string;
          created_at?: string;
          created_by: string;
          id?: string;
          note?: string | null;
          product_ids?: string[] | null;
          scope: NonNullable<Json>;
          status?: string;
          submitted_at?: string | null;
          submitted_by?: string | null;
          warehouse_id: string;
        };
        Update: {
          approved_at?: string | null;
          approved_by?: string | null;
          blind?: boolean;
          cancel_reason?: string | null;
          cancelled_at?: string | null;
          cancelled_by?: string | null;
          count_no?: string;
          created_at?: string;
          created_by?: string;
          id?: string;
          note?: string | null;
          product_ids?: string[] | null;
          scope?: NonNullable<Json>;
          status?: string;
          submitted_at?: string | null;
          submitted_by?: string | null;
          warehouse_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "stock_counts_warehouse_id_fkey";
            columns: ["warehouse_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["warehouse_id"];
          },
          {
            foreignKeyName: "stock_counts_warehouse_id_fkey";
            columns: ["warehouse_id"];
            isOneToOne: false;
            referencedRelation: "warehouses";
            referencedColumns: ["id"];
          },
        ];
      };
      stock_levels: {
        Row: {
          id: string;
          location_id: string;
          lot_id: string | null;
          on_hand: number;
          product_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          id?: string;
          location_id: string;
          lot_id?: string | null;
          on_hand?: number;
          product_id: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          location_id?: string;
          lot_id?: string | null;
          on_hand?: number;
          product_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "stock_levels_location_id_fkey";
            columns: ["location_id"];
            isOneToOne: false;
            referencedRelation: "locations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_levels_location_id_fkey";
            columns: ["location_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["location_id"];
          },
          {
            foreignKeyName: "stock_levels_lot_id_fkey";
            columns: ["lot_id"];
            isOneToOne: false;
            referencedRelation: "lots";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_levels_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_levels_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "v_product_stock_summary";
            referencedColumns: ["product_id"];
          },
          {
            foreignKeyName: "stock_levels_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["product_id"];
          },
        ];
      };
      stock_movements: {
        Row: {
          actor_id: string;
          avg_cost_after: number | null;
          balance_after: number;
          created_at: string;
          entered_qty: number | null;
          entered_uom: string | null;
          id: number;
          location_id: string;
          lot_id: string | null;
          movement_type: Database["public"]["Enums"]["movement_type"];
          product_id: string;
          qty_change: number;
          reason: string | null;
          reference_id: string | null;
          reference_type: string | null;
          revenue: number | null;
          unit_cost: number | null;
          unit_price: number | null;
          value_change: number | null;
        };
        ComputedFields: never;
        Insert: {
          actor_id: string;
          avg_cost_after?: number | null;
          balance_after: number;
          created_at?: string;
          entered_qty?: number | null;
          entered_uom?: string | null;
          id?: never;
          location_id: string;
          lot_id?: string | null;
          movement_type: Database["public"]["Enums"]["movement_type"];
          product_id: string;
          qty_change: number;
          reason?: string | null;
          reference_id?: string | null;
          reference_type?: string | null;
          revenue?: number | null;
          unit_cost?: number | null;
          unit_price?: number | null;
          value_change?: number | null;
        };
        Update: {
          actor_id?: string;
          avg_cost_after?: number | null;
          balance_after?: number;
          created_at?: string;
          entered_qty?: number | null;
          entered_uom?: string | null;
          id?: never;
          location_id?: string;
          lot_id?: string | null;
          movement_type?: Database["public"]["Enums"]["movement_type"];
          product_id?: string;
          qty_change?: number;
          reason?: string | null;
          reference_id?: string | null;
          reference_type?: string | null;
          revenue?: number | null;
          unit_cost?: number | null;
          unit_price?: number | null;
          value_change?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "stock_movements_location_id_fkey";
            columns: ["location_id"];
            isOneToOne: false;
            referencedRelation: "locations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_movements_location_id_fkey";
            columns: ["location_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["location_id"];
          },
          {
            foreignKeyName: "stock_movements_lot_id_fkey";
            columns: ["lot_id"];
            isOneToOne: false;
            referencedRelation: "lots";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_movements_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_movements_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "v_product_stock_summary";
            referencedColumns: ["product_id"];
          },
          {
            foreignKeyName: "stock_movements_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["product_id"];
          },
        ];
      };
      user_preferences: {
        Row: {
          last_warehouse_id: string | null;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          last_warehouse_id?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          last_warehouse_id?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "user_preferences_last_warehouse_id_fkey";
            columns: ["last_warehouse_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["warehouse_id"];
          },
          {
            foreignKeyName: "user_preferences_last_warehouse_id_fkey";
            columns: ["last_warehouse_id"];
            isOneToOne: false;
            referencedRelation: "warehouses";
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
      v_product_stock_summary: {
        Row: {
          available: number | null;
          customer_code: string | null;
          customer_id: string | null;
          nearest_expiry: string | null;
          on_hand_damaged: number | null;
          on_hand_storage: number | null;
          product_id: string | null;
          product_name: string | null;
          reorder_point: number | null;
          reserved: number | null;
          sku: string | null;
          unit: string | null;
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: "products_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "products_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["customer_id"];
          },
        ];
      };
      v_stock_count_lines: {
        Row: {
          count_id: string | null;
          counted_at: string | null;
          counted_by: string | null;
          counted_qty: number | null;
          expiry_date: string | null;
          id: string | null;
          location_code: string | null;
          location_id: string | null;
          lot_id: string | null;
          lot_no: string | null;
          product_id: string | null;
          product_name: string | null;
          recount_of: string | null;
          sku: string | null;
          superseded: boolean | null;
          unit: string | null;
          zero_confirmed: boolean | null;
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: "stock_count_lines_count_id_fkey";
            columns: ["count_id"];
            isOneToOne: false;
            referencedRelation: "stock_counts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_count_lines_location_id_fkey";
            columns: ["location_id"];
            isOneToOne: false;
            referencedRelation: "locations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_count_lines_location_id_fkey";
            columns: ["location_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["location_id"];
          },
          {
            foreignKeyName: "stock_count_lines_lot_id_fkey";
            columns: ["lot_id"];
            isOneToOne: false;
            referencedRelation: "lots";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_count_lines_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_count_lines_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "v_product_stock_summary";
            referencedColumns: ["product_id"];
          },
          {
            foreignKeyName: "stock_count_lines_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "v_stock_on_hand";
            referencedColumns: ["product_id"];
          },
          {
            foreignKeyName: "stock_count_lines_recount_of_fkey";
            columns: ["recount_of"];
            isOneToOne: false;
            referencedRelation: "stock_count_lines";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_count_lines_recount_of_fkey";
            columns: ["recount_of"];
            isOneToOne: false;
            referencedRelation: "v_stock_count_lines";
            referencedColumns: ["id"];
          },
        ];
      };
      v_stock_on_hand: {
        Row: {
          customer_code: string | null;
          customer_id: string | null;
          days_to_expiry: number | null;
          expiry_date: string | null;
          location_code: string | null;
          location_id: string | null;
          location_kind: Database["public"]["Enums"]["location_kind"] | null;
          lot_id: string | null;
          lot_no: string | null;
          on_hand: number | null;
          product_id: string | null;
          product_name: string | null;
          sku: string | null;
          stock_level_id: string | null;
          unit: string | null;
          unit_cost: number | null;
          value_thb: number | null;
          warehouse_code: string | null;
          warehouse_id: string | null;
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: "stock_levels_lot_id_fkey";
            columns: ["lot_id"];
            isOneToOne: false;
            referencedRelation: "lots";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Functions: {
      add_invoice_adjustment: {
        Args: {
          p_description_th: string;
          p_idempotency_key: string;
          p_invoice_id: string;
          p_quantity: number;
          p_reason: string;
          p_unit_price: number;
        };
        Returns: Json;
      };
      add_shipment_proof: {
        Args: {
          p_content_type: string;
          p_file_key: string;
          p_idempotency_key: string;
          p_issue_id: string;
          p_note: string;
          p_size_bytes: number;
        };
        Returns: Json;
      };
      adjust_stock: {
        Args: {
          p_idempotency_key: string;
          p_location_id: string;
          p_lot_id: string;
          p_product_id: string;
          p_qty_change: number;
          p_reason_code: string;
          p_reason_note: string;
          p_serials?: string[];
        };
        Returns: Json;
      };
      admin_db_size: { Args: Record<PropertyKey, never>; Returns: number };
      app_features: { Args: Record<PropertyKey, never>; Returns: Json };
      app_health: { Args: Record<PropertyKey, never>; Returns: Json };
      approve_stock_count: {
        Args: { p_count_id: string; p_idempotency_key: string };
        Returns: Json;
      };
      audit_log_tables: {
        Args: Record<PropertyKey, never>;
        Returns: {
          table_name: string;
        }[];
      };
      available_for_products: {
        Args: { p_product_ids: string[]; p_warehouse_id: string };
        Returns: {
          available: number;
          on_hand: number;
          product_id: string;
          reserved: number;
        }[];
      };
      cancel_order: {
        Args: {
          p_idempotency_key: string;
          p_order_id: string;
          p_reason: string;
        };
        Returns: Json;
      };
      cancel_shipment: {
        Args: {
          p_idempotency_key: string;
          p_issue_id: string;
          p_reason: string;
        };
        Returns: Json;
      };
      cancel_stock_count: {
        Args: {
          p_count_id: string;
          p_idempotency_key: string;
          p_reason: string;
        };
        Returns: Json;
      };
      close_inbound_receipt: {
        Args: {
          p_discrepancy_note: string;
          p_idempotency_key: string;
          p_receipt_id: string;
        };
        Returns: Json;
      };
      close_outbound_issue: {
        Args: {
          p_delivered_date: string;
          p_delivery_doc_no: string;
          p_idempotency_key: string;
          p_issue_id: string;
        };
        Returns: Json;
      };
      close_stale_quick_receipts: {
        Args: Record<PropertyKey, never>;
        Returns: number;
      };
      consumer_access_log_export: {
        Args: { p_customer_id: string; p_reason: string };
        Returns: Json;
      };
      consumer_access_logs: {
        Args: { p_customer_id: string; p_limit?: number };
        Returns: Json;
      };
      consumer_capabilities: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      consumer_duplicate_candidates: {
        Args: { p_customer_id: string; p_limit?: number };
        Returns: Json;
      };
      consumer_erase: {
        Args: { p_id: string; p_idempotency_key: string; p_reason: string };
        Returns: Json;
      };
      consumer_export: {
        Args: {
          p_channel: string;
          p_customer_id: string;
          p_from: string;
          p_reason: string;
          p_reveal?: boolean;
          p_tag_id: string;
          p_to: string;
        };
        Returns: Json;
      };
      consumer_get: { Args: { p_id: string }; Returns: Json };
      consumer_import_add_rows: {
        Args: { p_batch_id: string; p_idempotency_key: string; p_rows: Json };
        Returns: Json;
      };
      consumer_import_check: {
        Args: { p_batch_id: string; p_idempotency_key: string };
        Returns: Json;
      };
      consumer_import_commit: {
        Args: { p_batch_id: string; p_idempotency_key: string };
        Returns: Json;
      };
      consumer_import_decide: {
        Args: {
          p_batch_id: string;
          p_consumer_id: string;
          p_decision: string;
          p_idempotency_key: string;
          p_row_no: number;
        };
        Returns: Json;
      };
      consumer_import_detail: {
        Args: {
          p_after?: number;
          p_batch_id: string;
          p_limit?: number;
          p_match?: string;
        };
        Returns: Json;
      };
      consumer_import_discard: {
        Args: { p_batch_id: string; p_idempotency_key: string };
        Returns: Json;
      };
      consumer_import_start: {
        Args: {
          p_channel: string;
          p_channel_type: string;
          p_customer_id: string;
          p_file_name: string;
          p_idempotency_key: string;
          p_occurred_at?: string;
          p_source_note: string;
          p_tag_id: string;
        };
        Returns: Json;
      };
      consumer_merge: {
        Args: {
          p_idempotency_key: string;
          p_keep_id: string;
          p_merge_id: string;
          p_reason: string;
        };
        Returns: Json;
      };
      consumer_purge_customer: {
        Args: {
          p_confirm_code: string;
          p_customer_id: string;
          p_idempotency_key: string;
          p_reason: string;
        };
        Returns: Json;
      };
      consumer_report: {
        Args: {
          p_channel?: string;
          p_customer_id: string;
          p_from: string;
          p_tag_id?: string;
          p_to: string;
        };
        Returns: Json;
      };
      consumer_reveal: {
        Args: { p_id: string; p_reason: string };
        Returns: Json;
      };
      consumer_search: {
        Args: {
          p_channel?: string;
          p_cursor?: string;
          p_customer_id: string;
          p_from?: string;
          p_limit?: number;
          p_tag_id?: string;
          p_text?: string;
          p_to?: string;
        };
        Returns: Json;
      };
      consumer_tag_save: {
        Args: {
          p_customer_id: string;
          p_ends_on: string;
          p_id: string;
          p_idempotency_key: string;
          p_kind: string;
          p_name: string;
          p_starts_on: string;
        };
        Returns: Json;
      };
      consumer_tags_list: { Args: { p_customer_id?: string }; Returns: Json };
      consumer_upsert: {
        Args: {
          p_channel?: string;
          p_channel_type?: string;
          p_consumer_id: string;
          p_customer_id: string;
          p_email: string;
          p_full_name: string;
          p_idempotency_key: string;
          p_phone: string;
          p_reason: string;
          p_tag_ids: string[];
        };
        Returns: Json;
      };
      count_lines_review: {
        Args: { p_count_id: string };
        Returns: {
          after_approval: number;
          applied_delta: number;
          counted_at: string;
          counted_qty: number;
          current_on_hand: number;
          customer_code: string;
          delta: number;
          expiry_date: string;
          line_id: string;
          location_code: string;
          location_id: string;
          lot_id: string;
          lot_no: string;
          product_id: string;
          product_name: string;
          sku: string;
          system_qty_at_count: number;
          unit: string;
          versions: number;
          zero_confirmed: boolean;
        }[];
      };
      count_progress: {
        Args: { p_count_id: string };
        Returns: {
          lines_counted: number;
          lines_uncounted: number;
          locations_done: number;
          locations_total: number;
        }[];
      };
      count_uncounted: {
        Args: { p_count_id: string };
        Returns: {
          location_code: string;
          location_id: string;
          lot_id: string;
          lot_no: string;
          product_id: string;
          product_name: string;
          sku: string;
        }[];
      };
      create_inbound_receipt: {
        Args: {
          p_activity_ref: string;
          p_customer_id: string;
          p_idempotency_key: string;
          p_note: string;
          p_received_date: string;
          p_supplier_invoice_no: string;
          p_warehouse_id: string;
        };
        Returns: Json;
      };
      create_order: {
        Args: {
          p_customer_id: string;
          p_idempotency_key: string;
          p_items: Json;
          p_note: string;
          p_order_no: string;
          p_recipient: Json;
          p_warehouse_id: string;
        };
        Returns: Json;
      };
      create_outbound_issue: {
        Args: {
          p_activity_ref: string;
          p_customer_id: string;
          p_delivered_date: string;
          p_delivery_doc_no: string;
          p_idempotency_key: string;
          p_note: string;
          p_ship_to: string;
          p_warehouse_id: string;
        };
        Returns: Json;
      };
      create_stock_count: {
        Args: {
          p_blind: boolean;
          p_idempotency_key: string;
          p_note: string;
          p_scope: Json;
          p_warehouse_id: string;
        };
        Returns: Json;
      };
      dashboard_billing_actions: {
        Args: Record<PropertyKey, never>;
        Returns: {
          at: string;
          customer_code: string;
          kind: string;
          label: string;
          ref_id: string;
        }[];
      };
      dashboard_movements_daily: {
        Args: { p_days?: number; p_warehouse_id?: string };
        Returns: {
          day: string;
          qty_in: number;
          qty_out: number;
        }[];
      };
      dashboard_order_actions: {
        Args: { p_limit?: number; p_warehouse_id?: string };
        Returns: {
          created_at: string;
          customer_code: string;
          kind: string;
          order_id: string;
          order_no: string;
          sla_due_at: string;
          status: Database["public"]["Enums"]["order_status"];
        }[];
      };
      dashboard_order_kpis: {
        Args: { p_warehouse_id?: string };
        Returns: {
          created_today: number;
          overdue: number;
          packed: number;
          pending: number;
          picking: number;
          shipped_today: number;
        }[];
      };
      dashboard_pending_documents: {
        Args: { p_limit?: number; p_warehouse_id?: string };
        Returns: {
          created_at: string;
          customer_code: string;
          doc_id: string;
          doc_kind: string;
          doc_no: string;
          problem: string;
          reference_no: string;
        }[];
      };
      dashboard_recent_documents: {
        Args: { p_limit?: number; p_warehouse_id?: string };
        Returns: {
          created_at: string;
          customer_code: string;
          doc_id: string;
          doc_kind: string;
          doc_no: string;
          line_count: number;
          qty_ea: number;
        }[];
      };
      dashboard_sales_daily: {
        Args: { p_days?: number; p_warehouse_id?: string };
        Returns: {
          day: string;
          revenue_thb: number;
        }[];
      };
      demo_read_only: { Args: never; Returns: boolean };
      dashboard_stock_kpis: {
        Args: { p_warehouse_id?: string };
        Returns: {
          active_skus_with_stock: number;
          expired_lots_on_hand: number;
          gross_profit_month_thb: number;
          lots_without_cost: number;
          low_stock_count: number;
          near_expiry_lots: number;
          open_issues_missing_delivery_info: number;
          open_receipts_with_discrepancy: number;
          receipts_today: number;
          sales_month_thb: number;
          stock_value_thb: number;
          total_units_ea: number;
          units_issued_today: number;
          units_received_today: number;
        }[];
      };
      expiring_lots: {
        Args: { p_days?: number; p_limit?: number; p_warehouse_id?: string };
        Returns: {
          customer_code: string;
          customer_id: string;
          days_left: number;
          expiry_date: string;
          location_count: number;
          lot_id: string;
          lot_no: string;
          on_hand: number;
          product_id: string;
          product_name: string;
          sku: string;
        }[];
      };
      finalize_invoice: {
        Args: { p_idempotency_key: string; p_invoice_id: string };
        Returns: Json;
      };
      generate_invoice_draft: {
        Args: {
          p_customer_id: string;
          p_idempotency_key: string;
          p_month: string;
        };
        Returns: Json;
      };
      get_receipt_reconciliation: {
        Args: { p_receipt_id: string };
        Returns: {
          difference: number;
          expected_expiry: string;
          expected_qty: number;
          lot_no: string;
          product_id: string;
          product_name: string;
          received_expiry: string;
          received_qty: number;
          sku: string;
          status: string;
        }[];
      };
      import_orders: {
        Args: {
          p_customer_id: string;
          p_idempotency_key: string;
          p_rows: Json;
          p_warehouse_id: string;
        };
        Returns: Json;
      };
      import_products: {
        Args: {
          p_customer_id: string;
          p_idempotency_key: string;
          p_rows: Json;
          p_update_existing: boolean;
        };
        Returns: Json;
      };
      import_shipment_tracking: {
        Args: { p_idempotency_key: string; p_rows: Json };
        Returns: Json;
      };
      import_shipments: {
        Args: {
          p_customer_id: string;
          p_idempotency_key: string;
          p_rows: Json;
          p_warehouse_id: string;
        };
        Returns: Json;
      };
      import_stock: {
        Args: {
          p_activity_ref: string;
          p_customer_id: string;
          p_idempotency_key: string;
          p_received_date: string;
          p_rows: Json;
          p_supplier_invoice_no: string;
          p_warehouse_id: string;
        };
        Returns: Json;
      };
      ingest_carrier_events: { Args: { p_events: Json }; Returns: Json };
      issue_stock: {
        Args: {
          p_allocations: Json;
          p_idempotency_key: string;
          p_issue_id: string;
          p_override_reason: string;
          p_price_uom?: string;
          p_product_id: string;
          p_qty: number;
          p_serials?: string[];
          p_unit_price?: number;
          p_uom: string;
        };
        Returns: Json;
      };
      link_barcode: {
        Args: {
          p_barcode: string;
          p_idempotency_key: string;
          p_product_id: string;
          p_uom: string;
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
      low_stock_products: {
        Args: { p_limit?: number };
        Returns: {
          available: number;
          customer_code: string;
          customer_id: string;
          product_id: string;
          product_name: string;
          reorder_point: number;
          sku: string;
          unit: string;
        }[];
      };
      mark_notifications_read: { Args: { p_ids?: string[] }; Returns: number };
      mark_packed: {
        Args: { p_idempotency_key: string; p_order_id: string };
        Returns: Json;
      };
      mark_shipped: {
        Args: {
          p_carrier: string;
          p_carrier_other: string;
          p_carrier_tracking_no: string;
          p_idempotency_key: string;
          p_order_id: string;
        };
        Returns: Json;
      };
      my_notifications: {
        Args: { p_limit?: number };
        Returns: {
          body: string;
          created_at: string;
          id: string;
          is_read: boolean;
          payload: Json;
          title: string;
          type: string;
        }[];
      };
      my_unread_notification_count: {
        Args: Record<PropertyKey, never>;
        Returns: number;
      };
      order_item_prices: {
        Args: { p_order_id: string };
        Returns: {
          order_item_id: string;
          unit_price: number;
        }[];
      };
      order_pick_suggestions: {
        Args: { p_order_id: string };
        Returns: {
          expiry_date: string;
          location_code: string;
          location_id: string;
          lot_id: string;
          lot_no: string;
          on_hand: number;
          order_item_id: string;
          product_id: string;
          rank: number;
        }[];
      };
      pick_item: {
        Args: {
          p_idempotency_key: string;
          p_location_id: string;
          p_lot_id: string;
          p_order_item_id: string;
          p_override_reason?: string;
          p_qty: number;
          p_serials?: string[];
        };
        Returns: Json;
      };
      portal_client_movements: {
        Args: { p_activity_ref?: string; p_from: string; p_to: string };
        Returns: {
          activity: string;
          actor_name: string;
          bbd: string;
          delivered_date: string;
          delivery_doc_no: string;
          doc_no: string;
          doc_type: string;
          invoice_no: string;
          location_code: string;
          material_code: string;
          material_description: string;
          movement_date: string;
          qty_ea: number;
          received_date: string;
        }[];
      };
      portal_documents: {
        Args: {
          p_cursor?: string;
          p_from: string;
          p_kind?: string;
          p_limit?: number;
          p_to: string;
        };
        Returns: {
          activity: string;
          delivered_date: string;
          doc_date: string;
          doc_no: string;
          doc_type: string;
          reference_no: string;
          sort_key: string;
          status: string;
          total_ea: number;
        }[];
      };
      portal_kpis: {
        Args: Record<PropertyKey, never>;
        Returns: {
          expired_lots: number;
          issued_week_ea: number;
          lots_near_bbd: number;
          open_documents: number;
          orders_in_progress: number;
          received_week_ea: number;
          shipped_week: number;
          skus_with_stock: number;
          total_ea_on_hand: number;
        }[];
      };
      portal_shipment_events: {
        Args: { p_issue_no: string };
        Returns: {
          carrier: string;
          code: string;
          location: string;
          message: string;
          occurred_at: string;
        }[];
      };
      portal_shipment_lines: {
        Args: {
          p_cursor?: string;
          p_from?: string;
          p_limit?: number;
          p_search?: string;
          p_status?: string;
          p_to?: string;
        };
        Returns: {
          activity_ref: string;
          carrier: string;
          carrier_tracking_no: string;
          delivered_at: string;
          delivery_doc_no: string;
          delivery_status: string;
          expiry_date: string;
          issue_no: string;
          lot_no: string;
          note: string;
          product_description: string;
          product_name: string;
          proof_count: number;
          qty_ea: number;
          received_date: string;
          recipient_address: string;
          recipient_name: string;
          recipient_phone: string;
          recipient_postcode: string;
          shipped_date: string;
          sku: string;
          sort_key: string;
        }[];
      };
      portal_shipments: {
        Args: {
          p_cursor?: string;
          p_from?: string;
          p_limit?: number;
          p_search?: string;
          p_to?: string;
        };
        Returns: {
          activity_ref: string;
          carrier: string;
          carrier_tracking_no: string;
          created_at: string;
          delivered_at: string;
          delivery_status: string;
          issue_no: string;
          items: Json;
          proof_count: number;
          recipient_address: string;
          recipient_name: string;
          recipient_phone: string;
          recipient_postcode: string;
          sort_key: string;
        }[];
      };
      portal_stock: {
        Args: { p_cursor?: string; p_limit?: number; p_search?: string };
        Returns: {
          bbd: string;
          days_left: number;
          lot_no: string;
          material_code: string;
          material_description: string;
          pack_display: string;
          qty_damaged_ea: number;
          qty_ea: number;
          sort_key: string;
        }[];
      };
      preview_shipment_tracking: { Args: { p_rows: Json }; Returns: Json };
      product_prices: {
        Args: { p_product_ids: string[] };
        Returns: {
          product_id: string;
          selling_price: number;
          standard_cost: number;
        }[];
      };
      product_value_summary: {
        Args: { p_product_id: string };
        Returns: {
          rows_without_cost: number;
          total_on_hand: number;
          value_thb: number;
        }[];
      };
      quick_create_product: {
        Args: {
          p_barcode: string;
          p_case_barcode: string;
          p_case_qty: number;
          p_case_uom: string;
          p_customer_id: string;
          p_idempotency_key: string;
          p_name: string;
          p_selling_price: number;
          p_sku: string;
          p_standard_cost: number;
          p_track_expiry?: boolean;
          p_track_lots?: boolean;
          p_track_serial?: boolean;
          p_unit: string;
        };
        Returns: Json;
      };
      quick_receive: {
        Args: {
          p_cost_uom?: string;
          p_expiry_date: string;
          p_generate_serials?: boolean;
          p_idempotency_key: string;
          p_location_id: string;
          p_lot_no: string;
          p_product_id: string;
          p_qty: number;
          p_serials?: string[];
          p_unit_cost: number;
          p_uom: string;
          p_warehouse_id: string;
        };
        Returns: Json;
      };
      rate_limit_hit: {
        Args: { p_bucket: string; p_limit: number; p_window_seconds: number };
        Returns: boolean;
      };
      receipt_expected_costs: {
        Args: { p_receipt_id: string };
        Returns: {
          expected_id: string;
          unit_cost: number;
        }[];
      };
      receive_return: {
        Args: {
          p_carrier_tracking_no: string;
          p_customer_id: string;
          p_idempotency_key: string;
          p_items: Json;
          p_note: string;
          p_order_id: string;
          p_reason: string;
          p_warehouse_id: string;
        };
        Returns: Json;
      };
      receive_stock: {
        Args: {
          p_cost_uom?: string;
          p_expiry_date: string;
          p_generate_serials?: boolean;
          p_idempotency_key: string;
          p_location_id: string;
          p_lot_no: string;
          p_note: string;
          p_product_id: string;
          p_qty: number;
          p_receipt_id: string;
          p_serials?: string[];
          p_unit_cost?: number;
          p_uom: string;
        };
        Returns: Json;
      };
      recent_movements: {
        Args: { p_limit?: number; p_warehouse_id?: string };
        Returns: {
          actor_name: string;
          created_at: string;
          doc_no: string;
          id: number;
          location_code: string;
          movement_type: Database["public"]["Enums"]["movement_type"];
          product_name: string;
          qty_change: number;
          sku: string;
        }[];
      };
      remove_invoice_adjustment: {
        Args: { p_adjustment_id: string; p_idempotency_key: string };
        Returns: Json;
      };
      remove_shipment_proof: {
        Args: { p_idempotency_key: string; p_proof_id: string };
        Returns: Json;
      };
      report_aging: {
        Args: { p_customer_id?: string; p_warehouse_id?: string };
        Returns: {
          bucket: string;
          customer_code: string;
          days_since_movement: number;
          last_inbound_date: string;
          last_outbound_date: string;
          location_code: string;
          location_id: string;
          on_hand: number;
          product_id: string;
          product_name: string;
          sku: string;
          warehouse_code: string;
        }[];
      };
      report_aging_summary: {
        Args: { p_customer_id?: string; p_warehouse_id?: string };
        Returns: {
          bucket: string;
          places: number;
          skus: number;
          units: number;
        }[];
      };
      report_client_movements: {
        Args: {
          p_activity_ref?: string;
          p_customer_id: string;
          p_from: string;
          p_kind?: string;
          p_to: string;
        };
        Returns: {
          activity: string;
          actor_name: string;
          bbd: string;
          delivered_date: string;
          delivery_doc_no: string;
          doc_no: string;
          doc_type: string;
          invoice_no: string;
          location_code: string;
          material_code: string;
          material_description: string;
          movement_date: string;
          qty_ea: number;
          received_date: string;
          unit_cost: number;
          value_thb: number;
        }[];
      };
      report_client_stock: {
        Args: { p_as_of?: string; p_customer_id: string };
        Returns: {
          bbd: string;
          lot_no: string;
          material_code: string;
          material_description: string;
          pack_qty_per_unit: number;
          pack_uom: string;
          qty_damaged_ea: number;
          qty_ea: number;
          unit: string;
          unit_cost: number;
          value_thb: number;
        }[];
      };
      report_count_accuracy: {
        Args: { p_from: string; p_to: string; p_warehouse_id?: string };
        Returns: {
          accuracy_pct: number;
          approved_at: string;
          count_id: string;
          count_no: string;
          lines: number;
          row_kind: string;
          units_over: number;
          units_short: number;
          warehouse_code: string;
          zero_variance_lines: number;
        }[];
      };
      report_count_variance: {
        Args: { p_count_id: string };
        Returns: {
          abs_delta: number;
          accuracy_pct: number;
          applied_delta: number;
          counted_qty: number;
          delta: number;
          line_id: string;
          lines: number;
          location_code: string;
          lot_no: string;
          movement_id: number;
          product_name: string;
          row_kind: string;
          sku: string;
          system_qty_at_count: number;
          units_over: number;
          units_short: number;
          zero_variance_lines: number;
        }[];
      };
      report_expiring: {
        Args: {
          p_customer_id?: string;
          p_days?: number;
          p_warehouse_id?: string;
        };
        Returns: {
          customer_code: string;
          days_left: number;
          expired: boolean;
          expiry_date: string;
          location_count: number;
          lot_id: string;
          lot_no: string;
          on_hand: number;
          product_id: string;
          product_name: string;
          sku: string;
        }[];
      };
      report_loss_value: {
        Args: { p_customer_id: string; p_from: string; p_to: string };
        Returns: {
          product_id: string;
          product_name: string;
          qty_ea: number;
          reason: string;
          row_kind: string;
          rows_without_cost: number;
          sku: string;
          value_thb: number;
        }[];
      };
      report_movements: {
        Args: {
          p_actor_id?: string;
          p_cursor?: number;
          p_customer_id?: string;
          p_from: string;
          p_limit?: number;
          p_to: string;
          p_types?: Database["public"]["Enums"]["movement_type"][];
          p_warehouse_id?: string;
        };
        Returns: {
          actor_id: string;
          actor_name: string;
          balance_after: number;
          created_at: string;
          customer_code: string;
          entered_qty: number;
          entered_uom: string;
          expiry_date: string;
          id: number;
          location_code: string;
          lot_no: string;
          movement_type: Database["public"]["Enums"]["movement_type"];
          product_id: string;
          product_name: string;
          qty_change: number;
          reason: string;
          reference_id: string;
          reference_no: string;
          reference_type: string;
          sku: string;
          warehouse_code: string;
        }[];
      };
      report_orders_summary: {
        Args: {
          p_customer_id?: string;
          p_from: string;
          p_to: string;
          p_warehouse_id?: string;
        };
        Returns: {
          day: string;
          orders: number;
          status: Database["public"]["Enums"]["order_status"];
          units_ordered: number;
          units_shipped: number;
        }[];
      };
      report_returns: {
        Args: { p_customer_id?: string; p_from: string; p_to: string };
        Returns: {
          reason: string;
          return_rate_pct: number;
          returned_orders: number;
          returns_count: number;
          row_kind: string;
          shipped_orders: number;
          units_damaged: number;
          units_good: number;
        }[];
      };
      report_sales_by_product: {
        Args: {
          p_activity_ref?: string;
          p_customer_id: string;
          p_from: string;
          p_to: string;
        };
        Returns: {
          cost_thb: number;
          gross_profit_thb: number;
          margin_pct: number;
          product_id: string;
          product_name: string;
          qty_ea: number;
          revenue_thb: number;
          row_kind: string;
          rows_without_cost: number;
          rows_without_price: number;
          sku: string;
          unit: string;
        }[];
      };
      report_sales_daily: {
        Args: { p_customer_id: string; p_from: string; p_to: string };
        Returns: {
          cost_thb: number;
          day: string;
          gross_profit_thb: number;
          revenue_thb: number;
        }[];
      };
      report_shipment_lines: {
        Args: {
          p_cursor?: string;
          p_customer_id?: string;
          p_from?: string;
          p_limit?: number;
          p_search?: string;
          p_status?: string;
          p_to?: string;
        };
        Returns: {
          activity_ref: string;
          carrier: string;
          carrier_tracking_no: string;
          customer_code: string;
          delivered_at: string;
          delivery_doc_no: string;
          delivery_status: string;
          expiry_date: string;
          issue_no: string;
          lot_no: string;
          note: string;
          product_description: string;
          product_name: string;
          proof_count: number;
          qty_ea: number;
          received_date: string;
          recipient_address: string;
          recipient_name: string;
          recipient_phone: string;
          recipient_postcode: string;
          shipped_date: string;
          sku: string;
          sort_key: string;
        }[];
      };
      report_sla: {
        Args: { p_customer_id?: string; p_from: string; p_to: string };
        Returns: {
          avg_hours: number;
          on_time: number;
          on_time_pct: number;
          orders_shipped: number;
          overdue_now: number;
          p90_hours: number;
        }[];
      };
      report_sla_daily: {
        Args: { p_customer_id?: string; p_from: string; p_to: string };
        Returns: {
          day: string;
          on_time: number;
          shipped: number;
        }[];
      };
      report_stock_card: {
        Args: {
          p_from: string;
          p_lot_id?: string;
          p_product_id: string;
          p_to: string;
          p_warehouse_id?: string;
        };
        Returns: {
          actor_name: string;
          balance: number;
          created_at: string;
          entered_qty: number;
          entered_uom: string;
          expiry_date: string;
          location_code: string;
          lot_no: string;
          movement_id: number;
          movement_type: Database["public"]["Enums"]["movement_type"];
          qty_change: number;
          reason: string;
          reference_id: string;
          reference_no: string;
          reference_type: string;
          row_type: string;
          warehouse_code: string;
        }[];
      };
      report_stock_valuation: {
        Args: { p_as_of?: string; p_customer_id?: string };
        Returns: {
          avg_unit_cost: number;
          bbd: string;
          customer_code: string;
          damaged_value_thb: number;
          lot_id: string;
          lot_no: string;
          lots_without_cost: number;
          no_cost: boolean;
          product_id: string;
          product_name: string;
          qty_damaged_ea: number;
          qty_ea: number;
          row_kind: string;
          sku: string;
          total_value_thb: number;
          unit: string;
          value_thb: number;
        }[];
      };
      report_value_by_activity: {
        Args: { p_customer_id: string; p_from: string; p_to: string };
        Returns: {
          activity: string;
          documents: number;
          issued_ea: number;
          row_kind: string;
          rows_without_cost: number;
          value_thb: number;
        }[];
      };
      report_value_by_activity_documents: {
        Args: {
          p_activity?: string;
          p_customer_id: string;
          p_from: string;
          p_to: string;
        };
        Returns: {
          delivered_date: string;
          delivery_doc_no: string;
          issue_id: string;
          issue_no: string;
          issued_ea: number;
          rows_without_cost: number;
          status: string;
          value_thb: number;
        }[];
      };
      revalue_cost_pool: {
        Args: {
          p_idempotency_key: string;
          p_lot_id: string;
          p_new_avg: number;
          p_product_id: string;
          p_reason: string;
        };
        Returns: Json;
      };
      save_rate_card: {
        Args: {
          p_customer_id: string;
          p_effective_from: string;
          p_idempotency_key: string;
          p_lines: Json;
          p_note: string;
        };
        Returns: Json;
      };
      serial_lookup: {
        Args: { p_serial_no: string };
        Returns: {
          customer_code: string;
          expiry_date: string;
          history: Json;
          location_code: string;
          lot_no: string;
          product_id: string;
          product_name: string;
          serial_id: string;
          serial_no: string;
          sku: string;
          source: string;
          status: Database["public"]["Enums"]["serial_status"];
        }[];
      };
      set_consumer_access: {
        Args: {
          p_allowed: boolean;
          p_idempotency_key: string;
          p_user_id: string;
        };
        Returns: Json;
      };
      set_receipt_expected: {
        Args: {
          p_idempotency_key: string;
          p_lines: Json;
          p_receipt_id: string;
        };
        Returns: Json;
      };
      set_shipment_activity: {
        Args: {
          p_activity_ref: string;
          p_idempotency_key: string;
          p_issue_id: string;
        };
        Returns: Json;
      };
      set_shipment_status: {
        Args: {
          p_idempotency_key: string;
          p_issue_id: string;
          p_note: string;
          p_status: string;
        };
        Returns: Json;
      };
      set_shipment_tracking: {
        Args: {
          p_carrier: string;
          p_idempotency_key: string;
          p_issue_id: string;
          p_tracking: string;
        };
        Returns: Json;
      };
      ship_out: {
        Args: {
          p_activity_ref?: string;
          p_carrier: string;
          p_customer_id: string;
          p_idempotency_key: string;
          p_lines: Json;
          p_note: string;
          p_recipient: Json;
          p_tracking: string;
          p_warehouse_id: string;
        };
        Returns: Json;
      };
      shipment_events_list: {
        Args: { p_issue_id: string };
        Returns: {
          carrier: string;
          code: string;
          created_at: string;
          created_by: string;
          id: string;
          location: string;
          message: string;
          occurred_at: string;
          raw: Json;
          source: string;
        }[];
      };
      shipments_list: {
        Args: {
          p_carrier?: string;
          p_cursor?: string;
          p_customer_id?: string;
          p_from?: string;
          p_limit?: number;
          p_search?: string;
          p_status?: string;
          p_to?: string;
        };
        Returns: {
          activity_ref: string;
          carrier: string;
          carrier_tracking_no: string;
          created_at: string;
          customer_code: string;
          customer_id: string;
          customer_name: string;
          delivered_at: string;
          delivery_status: string;
          issue_id: string;
          issue_no: string;
          items: Json;
          proof_count: number;
          recipient_address: string;
          recipient_name: string;
          recipient_phone: string;
          recipient_postcode: string;
          sort_key: string;
          status_changed_at: string;
          status_note: string;
        }[];
      };
      stock_by_product: {
        Args: {
          p_cursor?: string;
          p_customer_id?: string;
          p_limit?: number;
          p_no_cost?: boolean;
          p_search?: string;
          p_warehouse_id?: string;
          p_within_days?: number;
        };
        Returns: {
          customer_code: string;
          damaged_ea: number;
          has_expired: boolean;
          has_soon: boolean;
          is_low: boolean;
          location_count: number;
          lot_count: number;
          nearest_expiry: string;
          pack_qty_per_unit: number;
          pack_uom: string;
          product_id: string;
          product_name: string;
          rows_without_cost: number;
          sku: string;
          sort_key: string;
          total_ea: number;
          unit: string;
          value_thb: number;
        }[];
      };
      stock_for_products: {
        Args: { p_product_ids: string[] };
        Returns: {
          pack_qty_per_unit: number;
          pack_uom: string;
          product_id: string;
          total_ea: number;
        }[];
      };
      stock_on_hand_totals: {
        Args: {
          p_customer_id?: string;
          p_location_kind?: Database["public"]["Enums"]["location_kind"];
          p_no_cost?: boolean;
          p_search?: string;
          p_warehouse_id?: string;
          p_within_days?: number;
        };
        Returns: {
          expired_lots: number;
          expired_rows: number;
          lot_count: number;
          product_count: number;
          row_count: number;
          rows_without_cost: number;
          soon_lots: number;
          soon_rows: number;
          total_on_hand: number;
          total_value_thb: number;
        }[];
      };
      submit_count_line: {
        Args: {
          p_count_id: string;
          p_counted_qty: number;
          p_idempotency_key: string;
          p_location_id: string;
          p_lot_id: string;
          p_product_id: string;
        };
        Returns: Json;
      };
      submit_stock_count: {
        Args: {
          p_confirm_uncounted_zero?: boolean;
          p_count_id: string;
          p_idempotency_key: string;
        };
        Returns: Json;
      };
      suggest_fefo: {
        Args: { p_issue_id: string; p_product_id: string; p_qty_ea: number };
        Returns: {
          expiry_date: string;
          location_code: string;
          location_id: string;
          lot_id: string;
          lot_no: string;
          qty: number;
          shortfall: number;
        }[];
      };
      track_gate: { Args: { p_ip_hash: string }; Returns: boolean };
      track_lookup: { Args: { p_code: string }; Returns: Json };
      transfer_stock: {
        Args: {
          p_from_location_id: string;
          p_idempotency_key: string;
          p_lot_id: string;
          p_product_id: string;
          p_qty: number;
          p_serials?: string[];
          p_to_location_id: string;
        };
        Returns: Json;
      };
      undo_quick_receive: {
        Args: { p_idempotency_key: string; p_movement_id: number };
        Returns: Json;
      };
      unpick_item: {
        Args: { p_idempotency_key: string; p_pick_id: string };
        Returns: Json;
      };
      void_invoice: {
        Args: {
          p_idempotency_key: string;
          p_invoice_id: string;
          p_reason: string;
        };
        Returns: Json;
      };
    };
    Enums: {
      app_role: "admin" | "staff" | "customer";
      location_kind: "storage" | "receiving" | "damaged" | "shipping";
      movement_type:
        | "receive"
        | "issue"
        | "adjust"
        | "transfer_out"
        | "transfer_in"
        | "pick"
        | "unpick"
        | "return"
        | "count"
        | "import";
      order_status: "pending" | "picking" | "packed" | "shipped" | "cancelled";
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
      movement_type: [
        "receive",
        "issue",
        "adjust",
        "transfer_out",
        "transfer_in",
        "pick",
        "unpick",
        "return",
        "count",
        "import",
      ],
      order_status: ["pending", "picking", "packed", "shipped", "cancelled"],
      serial_status: ["in_stock", "picked", "shipped", "damaged", "lost"],
    },
  },
} as const;

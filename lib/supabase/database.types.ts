/**
 * Hand-maintained schema mirror for migrations 0001–0029.
 * Regenerate from a live project when convenient:
 *   supabase gen types typescript --linked > lib/supabase/database.types.ts
 */
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
      customer_identities: {
        Row: {
          id: string;
          auth_user_id: string | null;
          email: string | null;
          first_name: string | null;
          last_name: string | null;
          full_name: string | null;
          phone: string | null;
          phone_lookup_hash: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          auth_user_id?: string | null;
          email?: string | null;
          first_name?: string | null;
          last_name?: string | null;
          full_name?: string | null;
          phone?: string | null;
          phone_lookup_hash?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          auth_user_id?: string | null;
          email?: string | null;
          first_name?: string | null;
          last_name?: string | null;
          full_name?: string | null;
          phone?: string | null;
          phone_lookup_hash?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      audit_log_entries: {
        Row: {
          id: string;
          actor_user_id: string | null;
          action: string;
          target_tenant_id: string | null;
          masquerade_session_id: string | null;
          payload: Json | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          actor_user_id?: string | null;
          action: string;
          target_tenant_id?: string | null;
          masquerade_session_id?: string | null;
          payload?: Json | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          actor_user_id?: string | null;
          action?: string;
          target_tenant_id?: string | null;
          masquerade_session_id?: string | null;
          payload?: Json | null;
          created_at?: string;
        };
        Relationships: [];
      };
      auth_handoff_tokens: {
        Row: {
          id: string;
          token_hash: string;
          user_id: string;
          target_origin: string;
          next_path: string;
          used_passkey: boolean;
          mfa_verified: boolean;
          expires_at: string;
          consumed_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          token_hash: string;
          user_id: string;
          target_origin: string;
          next_path?: string;
          used_passkey?: boolean;
          mfa_verified?: boolean;
          expires_at: string;
          consumed_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          token_hash?: string;
          user_id?: string;
          target_origin?: string;
          next_path?: string;
          used_passkey?: boolean;
          mfa_verified?: boolean;
          expires_at?: string;
          consumed_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      tenant_payment_events: {
        Row: {
          id: string;
          tenant_id: string;
          payment_id: string | null;
          invoice_id: string | null;
          bank_transaction_id: string | null;
          actor_user_id: string | null;
          action: string;
          detail: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          payment_id?: string | null;
          invoice_id?: string | null;
          bank_transaction_id?: string | null;
          actor_user_id?: string | null;
          action: string;
          detail?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          payment_id?: string | null;
          invoice_id?: string | null;
          bank_transaction_id?: string | null;
          actor_user_id?: string | null;
          action?: string;
          detail?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_payment_events_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_payment_events_payment_id_fkey';
            columns: ['payment_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_invoice_payments';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_payment_events_invoice_id_fkey';
            columns: ['invoice_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_invoices';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_payment_events_bank_transaction_id_fkey';
            columns: ['bank_transaction_id'];
            isOneToOne: false;
            referencedRelation: 'bank_transactions';
            referencedColumns: ['id'];
          },
        ];
      };
      bank_links: {
        Row: {
          id: string;
          tenant_id: string;
          plaid_item_id: string;
          plaid_access_token: string;
          plaid_institution_id: string | null;
          institution_name: string | null;
          plaid_account_id: string;
          account_name: string | null;
          account_mask: string | null;
          account_type: string | null;
          account_subtype: string | null;
          transactions_cursor: string | null;
          status: Database['public']['Enums']['bank_link_status'];
          last_synced_at: string | null;
          last_sync_error: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          plaid_item_id: string;
          plaid_access_token: string;
          plaid_institution_id?: string | null;
          institution_name?: string | null;
          plaid_account_id: string;
          account_name?: string | null;
          account_mask?: string | null;
          account_type?: string | null;
          account_subtype?: string | null;
          transactions_cursor?: string | null;
          status?: Database['public']['Enums']['bank_link_status'];
          last_synced_at?: string | null;
          last_sync_error?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          plaid_item_id?: string;
          plaid_access_token?: string;
          plaid_institution_id?: string | null;
          institution_name?: string | null;
          plaid_account_id?: string;
          account_name?: string | null;
          account_mask?: string | null;
          account_type?: string | null;
          account_subtype?: string | null;
          transactions_cursor?: string | null;
          status?: Database['public']['Enums']['bank_link_status'];
          last_synced_at?: string | null;
          last_sync_error?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'bank_links_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: true;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      bank_transactions: {
        Row: {
          id: string;
          tenant_id: string;
          bank_link_id: string;
          plaid_transaction_id: string;
          amount_cents: number;
          posted_date: string;
          authorized_date: string | null;
          name: string | null;
          merchant_name: string | null;
          payment_channel: string | null;
          pending: boolean;
          iso_currency_code: string;
          matched_payment_id: string | null;
          raw: Json | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          bank_link_id: string;
          plaid_transaction_id: string;
          amount_cents: number;
          posted_date: string;
          authorized_date?: string | null;
          name?: string | null;
          merchant_name?: string | null;
          payment_channel?: string | null;
          pending?: boolean;
          iso_currency_code?: string;
          matched_payment_id?: string | null;
          raw?: Json | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          bank_link_id?: string;
          plaid_transaction_id?: string;
          amount_cents?: number;
          posted_date?: string;
          authorized_date?: string | null;
          name?: string | null;
          merchant_name?: string | null;
          payment_channel?: string | null;
          pending?: boolean;
          iso_currency_code?: string;
          matched_payment_id?: string | null;
          raw?: Json | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'bank_transactions_bank_link_id_fkey';
            columns: ['bank_link_id'];
            isOneToOne: false;
            referencedRelation: 'bank_links';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'bank_transactions_matched_payment_id_fkey';
            columns: ['matched_payment_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_invoice_payments';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'bank_transactions_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      payment_match_suggestions: {
        Row: {
          id: string;
          tenant_id: string;
          bank_transaction_id: string;
          invoice_id: string;
          confidence_score: number;
          status: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          bank_transaction_id: string;
          invoice_id: string;
          confidence_score: number;
          status?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          bank_transaction_id?: string;
          invoice_id?: string;
          confidence_score?: number;
          status?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'payment_match_suggestions_bank_transaction_id_fkey';
            columns: ['bank_transaction_id'];
            isOneToOne: false;
            referencedRelation: 'bank_transactions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'payment_match_suggestions_invoice_id_fkey';
            columns: ['invoice_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_invoices';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'payment_match_suggestions_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      customer_support_messages: {
        Row: {
          id: string;
          thread_id: string;
          author_user_id: string | null;
          author_display_name: string | null;
          body: string;
          is_from_customer: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          thread_id: string;
          author_user_id?: string | null;
          author_display_name?: string | null;
          body: string;
          is_from_customer?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          thread_id?: string;
          author_user_id?: string | null;
          author_display_name?: string | null;
          body?: string;
          is_from_customer?: boolean;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'customer_support_messages_thread_id_fkey';
            columns: ['thread_id'];
            isOneToOne: false;
            referencedRelation: 'customer_support_threads';
            referencedColumns: ['id'];
          },
        ];
      };
      customer_support_threads: {
        Row: {
          id: string;
          tenant_id: string;
          customer_id: string;
          subject: string;
          status: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          customer_id: string;
          subject?: string;
          status?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          customer_id?: string;
          subject?: string;
          status?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'customer_support_threads_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'customer_support_threads_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      platform_support_messages: {
        Row: {
          id: string;
          ticket_id: string;
          author_user_id: string | null;
          author_side: Database['public']['Enums']['platform_support_message_side'];
          body: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          ticket_id: string;
          author_user_id?: string | null;
          author_side: Database['public']['Enums']['platform_support_message_side'];
          body: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          ticket_id?: string;
          author_user_id?: string | null;
          author_side?: Database['public']['Enums']['platform_support_message_side'];
          body?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'platform_support_messages_ticket_id_fkey';
            columns: ['ticket_id'];
            isOneToOne: false;
            referencedRelation: 'platform_support_tickets';
            referencedColumns: ['id'];
          },
        ];
      };
      platform_support_tickets: {
        Row: {
          id: string;
          tenant_id: string;
          subject: string;
          status: Database['public']['Enums']['platform_support_ticket_status'];
          category: Database['public']['Enums']['platform_support_ticket_category'];
          created_by_user_id: string;
          assigned_to_user_id: string | null;
          created_at: string;
          updated_at: string;
          closed_at: string | null;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          subject: string;
          status?: Database['public']['Enums']['platform_support_ticket_status'];
          category?: Database['public']['Enums']['platform_support_ticket_category'];
          created_by_user_id: string;
          assigned_to_user_id?: string | null;
          created_at?: string;
          updated_at?: string;
          closed_at?: string | null;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          subject?: string;
          status?: Database['public']['Enums']['platform_support_ticket_status'];
          category?: Database['public']['Enums']['platform_support_ticket_category'];
          created_by_user_id?: string;
          assigned_to_user_id?: string | null;
          created_at?: string;
          updated_at?: string;
          closed_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'platform_support_tickets_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      support_push_subscriptions: {
        Row: {
          id: string;
          user_id: string;
          audience: string;
          tenant_id: string | null;
          endpoint: string;
          p256dh: string;
          auth_key: string;
          expiration_time: string | null;
          user_agent: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          audience: string;
          tenant_id?: string | null;
          endpoint: string;
          p256dh: string;
          auth_key: string;
          expiration_time?: string | null;
          user_agent?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          audience?: string;
          tenant_id?: string | null;
          endpoint?: string;
          p256dh?: string;
          auth_key?: string;
          expiration_time?: string | null;
          user_agent?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'support_push_subscriptions_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      platform_outreach_campaigns: {
        Row: {
          id: string;
          name: string;
          status: string;
          recipient_count: number;
          sent_count: number;
          delivered_count: number;
          opened_count: number;
          clicked_count: number;
          bounced_count: number;
          replied_count: number;
          skipped_count: number;
          failed_count: number;
          error_message: string | null;
          created_by_user_id: string | null;
          queued_at: string | null;
          sent_at: string | null;
          created_at: string;
          updated_at: string;
          signature_enabled: boolean;
          signature_name: string | null;
          signature_title: string | null;
          signature_company: string | null;
          signature_email: string | null;
          signature_phone: string | null;
          signature_website: string | null;
          signature_logo_url: string | null;
        };
        Insert: {
          id?: string;
          name: string;
          status?: string;
          recipient_count?: number;
          sent_count?: number;
          delivered_count?: number;
          opened_count?: number;
          clicked_count?: number;
          bounced_count?: number;
          replied_count?: number;
          skipped_count?: number;
          failed_count?: number;
          error_message?: string | null;
          created_by_user_id?: string | null;
          queued_at?: string | null;
          sent_at?: string | null;
          created_at?: string;
          updated_at?: string;
          signature_enabled?: boolean;
          signature_name?: string | null;
          signature_title?: string | null;
          signature_company?: string | null;
          signature_email?: string | null;
          signature_phone?: string | null;
          signature_website?: string | null;
          signature_logo_url?: string | null;
        };
        Update: {
          id?: string;
          name?: string;
          status?: string;
          recipient_count?: number;
          sent_count?: number;
          delivered_count?: number;
          opened_count?: number;
          clicked_count?: number;
          bounced_count?: number;
          replied_count?: number;
          skipped_count?: number;
          failed_count?: number;
          error_message?: string | null;
          created_by_user_id?: string | null;
          queued_at?: string | null;
          sent_at?: string | null;
          created_at?: string;
          updated_at?: string;
          signature_enabled?: boolean;
          signature_name?: string | null;
          signature_title?: string | null;
          signature_company?: string | null;
          signature_email?: string | null;
          signature_phone?: string | null;
          signature_website?: string | null;
          signature_logo_url?: string | null;
        };
        Relationships: [];
      };
      platform_outreach_recipients: {
        Row: {
          id: string;
          campaign_id: string;
          business_name: string | null;
          owner_name: string | null;
          email: string;
          email_normalized: string;
          phone: string | null;
          city: string | null;
          county: string | null;
          state: string | null;
          business_type: string | null;
          website: string | null;
          notes: string | null;
          subject: string;
          body_text: string;
          status: string;
          resend_email_id: string | null;
          error_message: string | null;
          sent_at: string | null;
          delivered_at: string | null;
          opened_at: string | null;
          clicked_at: string | null;
          bounced_at: string | null;
          response_status: string;
          response_notes: string | null;
          responded_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          campaign_id: string;
          business_name?: string | null;
          owner_name?: string | null;
          email: string;
          email_normalized: string;
          phone?: string | null;
          city?: string | null;
          county?: string | null;
          state?: string | null;
          business_type?: string | null;
          website?: string | null;
          notes?: string | null;
          subject: string;
          body_text: string;
          status?: string;
          resend_email_id?: string | null;
          error_message?: string | null;
          sent_at?: string | null;
          delivered_at?: string | null;
          opened_at?: string | null;
          clicked_at?: string | null;
          bounced_at?: string | null;
          response_status?: string;
          response_notes?: string | null;
          responded_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          campaign_id?: string;
          business_name?: string | null;
          owner_name?: string | null;
          email?: string;
          email_normalized?: string;
          phone?: string | null;
          city?: string | null;
          county?: string | null;
          state?: string | null;
          business_type?: string | null;
          website?: string | null;
          notes?: string | null;
          subject?: string;
          body_text?: string;
          status?: string;
          resend_email_id?: string | null;
          error_message?: string | null;
          sent_at?: string | null;
          delivered_at?: string | null;
          opened_at?: string | null;
          clicked_at?: string | null;
          bounced_at?: string | null;
          response_status?: string;
          response_notes?: string | null;
          responded_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'platform_outreach_recipients_campaign_id_fkey';
            columns: ['campaign_id'];
            isOneToOne: false;
            referencedRelation: 'platform_outreach_campaigns';
            referencedColumns: ['id'];
          },
        ];
      };
      platform_outreach_suppressions: {
        Row: {
          id: string;
          email_normalized: string;
          reason: string;
          source: string;
          campaign_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          email_normalized: string;
          reason: string;
          source?: string;
          campaign_id?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          email_normalized?: string;
          reason?: string;
          source?: string;
          campaign_id?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'platform_outreach_suppressions_campaign_id_fkey';
            columns: ['campaign_id'];
            isOneToOne: false;
            referencedRelation: 'platform_outreach_campaigns';
            referencedColumns: ['id'];
          },
        ];
      };
      platform_fraud_signals: {
        Row: {
          id: string;
          tenant_id: string;
          signal_key: string;
          window_start: string;
          score: number;
          severity: string;
          title: string;
          detail: string;
          evidence: Json;
          status: string;
          detected_at: string;
          reviewed_at: string | null;
          reviewed_by_user_id: string | null;
          review_note: string | null;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          signal_key: string;
          window_start: string;
          score: number;
          severity: string;
          title: string;
          detail: string;
          evidence?: Json;
          status?: string;
          detected_at?: string;
          reviewed_at?: string | null;
          reviewed_by_user_id?: string | null;
          review_note?: string | null;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          signal_key?: string;
          window_start?: string;
          score?: number;
          severity?: string;
          title?: string;
          detail?: string;
          evidence?: Json;
          status?: string;
          detected_at?: string;
          reviewed_at?: string | null;
          reviewed_by_user_id?: string | null;
          review_note?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'platform_fraud_signals_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      platform_fraud_playbook_runs: {
        Row: {
          id: string;
          tenant_id: string;
          actor_user_id: string | null;
          reason: string;
          stripe_action: string;
          block_owner_email: boolean;
          outcome: string;
          steps: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          actor_user_id?: string | null;
          reason: string;
          stripe_action: string;
          block_owner_email?: boolean;
          outcome: string;
          steps?: Json;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          actor_user_id?: string | null;
          reason?: string;
          stripe_action?: string;
          block_owner_email?: boolean;
          outcome?: string;
          steps?: Json;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'platform_fraud_playbook_runs_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      platform_signup_email_blocks: {
        Row: {
          id: string;
          email_normalized: string;
          reason: string | null;
          source: string;
          source_tenant_id: string | null;
          source_tenant_slug: string | null;
          created_by_user_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          email_normalized: string;
          reason?: string | null;
          source?: string;
          source_tenant_id?: string | null;
          source_tenant_slug?: string | null;
          created_by_user_id?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          email_normalized?: string;
          reason?: string | null;
          source?: string;
          source_tenant_id?: string | null;
          source_tenant_slug?: string | null;
          created_by_user_id?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      platform_seo_task_completions: {
        Row: {
          task_id: string;
          completed_at: string;
          completed_by_user_id: string | null;
          notes: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          task_id: string;
          completed_at?: string;
          completed_by_user_id?: string | null;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          task_id?: string;
          completed_at?: string;
          completed_by_user_id?: string | null;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'platform_seo_task_completions_completed_by_user_id_fkey';
            columns: ['completed_by_user_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      customer_tenant_links: {
        Row: {
          id: string;
          customer_identity_id: string;
          tenant_id: string;
          customer_id: string;
          is_primary: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          customer_identity_id: string;
          tenant_id: string;
          customer_id: string;
          is_primary?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          customer_identity_id?: string;
          tenant_id?: string;
          customer_id?: string;
          is_primary?: boolean;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'customer_tenant_links_customer_identity_id_fkey';
            columns: ['customer_identity_id'];
            isOneToOne: false;
            referencedRelation: 'customer_identities';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'customer_tenant_links_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'customer_tenant_links_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      customer_portal_invites: {
        Row: {
          token: string;
          tenant_id: string;
          customer_id: string;
          customer_identity_id: string;
          email_normalized: string;
          invited_by_user_id: string | null;
          expires_at: string;
          used_at: string | null;
          created_at: string;
        };
        Insert: {
          token?: string;
          tenant_id: string;
          customer_id: string;
          customer_identity_id: string;
          email_normalized: string;
          invited_by_user_id?: string | null;
          expires_at: string;
          used_at?: string | null;
          created_at?: string;
        };
        Update: {
          token?: string;
          tenant_id?: string;
          customer_id?: string;
          customer_identity_id?: string;
          email_normalized?: string;
          invited_by_user_id?: string | null;
          expires_at?: string;
          used_at?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'customer_portal_invites_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'customer_portal_invites_customer_identity_id_fkey';
            columns: ['customer_identity_id'];
            isOneToOne: false;
            referencedRelation: 'customer_identities';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'customer_portal_invites_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      customer_portal_requests: {
        Row: {
          id: string;
          tenant_id: string;
          customer_id: string;
          property_id: string | null;
          visit_id: string | null;
          thread_id: string | null;
          kind: 'cleaning' | 'profile_change' | 'property_change' | 'cancel';
          change_field: 'name' | 'email' | 'phone' | 'address' | 'other' | null;
          service_label: string | null;
          preferred_dates: string | null;
          details: string;
          status: 'new' | 'handled' | 'declined';
          created_by_user_id: string | null;
          created_at: string;
          updated_at: string;
          handled_at: string | null;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          customer_id: string;
          property_id?: string | null;
          visit_id?: string | null;
          thread_id?: string | null;
          kind: 'cleaning' | 'profile_change' | 'property_change' | 'cancel';
          change_field?: 'name' | 'email' | 'phone' | 'address' | 'other' | null;
          service_label?: string | null;
          preferred_dates?: string | null;
          details?: string;
          status?: 'new' | 'handled' | 'declined';
          created_by_user_id?: string | null;
          created_at?: string;
          updated_at?: string;
          handled_at?: string | null;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          customer_id?: string;
          property_id?: string | null;
          visit_id?: string | null;
          thread_id?: string | null;
          kind?: 'cleaning' | 'profile_change' | 'property_change' | 'cancel';
          change_field?: 'name' | 'email' | 'phone' | 'address' | 'other' | null;
          service_label?: string | null;
          preferred_dates?: string | null;
          details?: string;
          status?: 'new' | 'handled' | 'declined';
          created_by_user_id?: string | null;
          created_at?: string;
          updated_at?: string;
          handled_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'customer_portal_requests_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'customer_portal_requests_property_id_fkey';
            columns: ['property_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_customer_properties';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'customer_portal_requests_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'customer_portal_requests_thread_id_fkey';
            columns: ['thread_id'];
            isOneToOne: false;
            referencedRelation: 'customer_support_threads';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'customer_portal_requests_visit_id_fkey';
            columns: ['visit_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_scheduled_visits';
            referencedColumns: ['id'];
          },
        ];
      };
      employee_invites: {
        Row: {
          token: string;
          tenant_id: string;
          email_normalized: string;
          invited_role: Database['public']['Enums']['tenant_role'];
          invited_by_user_id: string | null;
          expires_at: string;
          used_at: string | null;
          created_at: string;
          role_id: string | null;
        };
        Insert: {
          token?: string;
          tenant_id: string;
          email_normalized: string;
          invited_role: Database['public']['Enums']['tenant_role'];
          invited_by_user_id?: string | null;
          expires_at: string;
          used_at?: string | null;
          created_at?: string;
          role_id?: string | null;
        };
        Update: {
          token?: string;
          tenant_id?: string;
          email_normalized?: string;
          invited_role?: Database['public']['Enums']['tenant_role'];
          invited_by_user_id?: string | null;
          expires_at?: string;
          used_at?: string | null;
          created_at?: string;
          role_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'employee_invites_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'employee_invites_role_id_fkey';
            columns: ['role_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_roles';
            referencedColumns: ['id'];
          },
        ];
      };
      marketing_inquiries: {
        Row: {
          id: string;
          name: string;
          email: string;
          company: string | null;
          message: string;
          status: 'new' | 'contacted' | 'closed';
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          email: string;
          company?: string | null;
          message: string;
          status?: 'new' | 'contacted' | 'closed';
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          email?: string;
          company?: string | null;
          message?: string;
          status?: 'new' | 'contacted' | 'closed';
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };

      founding_card_alerts: {
        Row: {
          id: string;
          tenant_id: string;
          kind: string;
          detail: string;
          created_at: string;
          sent_at: string | null;
          last_error: string | null;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          kind: string;
          detail: string;
          created_at?: string;
          sent_at?: string | null;
          last_error?: string | null;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          kind?: string;
          detail?: string;
          created_at?: string;
          sent_at?: string | null;
          last_error?: string | null;
        };
        Relationships: [];
      };
      founding_card_controls: {
        Row: {
          tenant_id: string;
          state: 'off' | 'enabled' | 'paused' | 'converted';
          pause_reason: string | null;
          paused_at: string | null;
          restored_at: string | null;
          converted_at: string | null;
          verified_at: string | null;
          verified_by: string | null;
          verification_items: string | null;
          verification_note: string | null;
          failure_reset_at: string | null;
          month_cap_cents: number;
          shutdown_pending: boolean;
          shutdown_error: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          tenant_id: string;
          state?: 'off' | 'enabled' | 'paused' | 'converted';
          pause_reason?: string | null;
          paused_at?: string | null;
          restored_at?: string | null;
          converted_at?: string | null;
          verified_at?: string | null;
          verified_by?: string | null;
          verification_items?: string | null;
          verification_note?: string | null;
          failure_reset_at?: string | null;
          month_cap_cents?: number;
          shutdown_pending?: boolean;
          shutdown_error?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          tenant_id?: string;
          state?: 'off' | 'enabled' | 'paused' | 'converted';
          pause_reason?: string | null;
          paused_at?: string | null;
          restored_at?: string | null;
          converted_at?: string | null;
          verified_at?: string | null;
          verified_by?: string | null;
          verification_items?: string | null;
          verification_note?: string | null;
          failure_reset_at?: string | null;
          month_cap_cents?: number;
          shutdown_pending?: boolean;
          shutdown_error?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      founding_card_events: {
        Row: {
          id: string;
          tenant_id: string;
          kind: string;
          status: string;
          attempt_key: string;
          stripe_id: string | null;
          invoice_id: string | null;
          amount_cents: number;
          ip_hash: string | null;
          office_started: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          kind: string;
          status: string;
          attempt_key: string;
          stripe_id?: string | null;
          invoice_id?: string | null;
          amount_cents?: number;
          ip_hash?: string | null;
          office_started?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          kind?: string;
          status?: string;
          attempt_key?: string;
          stripe_id?: string | null;
          invoice_id?: string | null;
          amount_cents?: number;
          ip_hash?: string | null;
          office_started?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      founding_offer_email_deliveries: {
        Row: {
          tenant_id: string;
          kind: 'reminder_21' | 'reminder_3' | 'locked' | 'deletion_warning';
          recipient: string;
          sent_at: string | null;
          last_error: string | null;
          updated_at: string;
        };
        Insert: {
          tenant_id: string;
          kind: 'reminder_21' | 'reminder_3' | 'locked' | 'deletion_warning';
          recipient: string;
          sent_at?: string | null;
          last_error?: string | null;
          updated_at?: string;
        };
        Update: {
          tenant_id?: string;
          kind?: 'reminder_21' | 'reminder_3' | 'locked' | 'deletion_warning';
          recipient?: string;
          sent_at?: string | null;
          last_error?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      founding_offers: {
        Row: {
          tenant_id: string;
          marked_by: string;
          marked_at: string;
          plan: 'starter' | 'business' | null;
          choice: 'monthly_half' | 'prepaid' | null;
          choice_at: string | null;
          free_ends_at: string | null;
          offer_ends_at: string | null;
          paid_started_at: string | null;
          first_paid_at: string | null;
          first_payment_pending_at: string | null;
          prepaid_checkout_session_id: string | null;
          prepaid_payment_intent_id: string | null;
          checkout_session_id: string | null;
          checkout_session_expires_at: string | null;
          yes_checkout_session_id: string | null;
          yes_checkout_session_expires_at: string | null;
          stripe_subscription_id: string | null;
          continue_subscription_id: string | null;
          stripe_schedule_id: string | null;
          stripe_payment_method_id: string | null;
          extra_charge_alert_at: string | null;
          extra_charge_alert_detail: string | null;
          checkout_claim_token: string | null;
          checkout_claimed_at: string | null;
          yes_claim_token: string | null;
          yes_claimed_at: string | null;
          continue_yes_at: string | null;
          continue_yes_by: string | null;
          continue_yes_price_cents: number | null;
          continue_yes_shown_price: string | null;
          reminder_21_sent_at: string | null;
          reminder_3_sent_at: string | null;
          reminder_21_error: string | null;
          reminder_3_error: string | null;
          lock_email_sent_at: string | null;
          lock_email_error: string | null;
          deletion_warning_sent_at: string | null;
          deletion_warning_error: string | null;
          status: 'marked' | 'checkout_pending' | 'paid' | 'continued' | 'locked' | 'refunded';
          refunded_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          tenant_id: string;
          marked_by: string;
          marked_at?: string;
          plan?: 'starter' | 'business' | null;
          choice?: 'monthly_half' | 'prepaid' | null;
          choice_at?: string | null;
          free_ends_at?: string | null;
          offer_ends_at?: string | null;
          paid_started_at?: string | null;
          first_paid_at?: string | null;
          first_payment_pending_at?: string | null;
          prepaid_checkout_session_id?: string | null;
          prepaid_payment_intent_id?: string | null;
          checkout_session_id?: string | null;
          checkout_session_expires_at?: string | null;
          yes_checkout_session_id?: string | null;
          yes_checkout_session_expires_at?: string | null;
          stripe_subscription_id?: string | null;
          continue_subscription_id?: string | null;
          stripe_schedule_id?: string | null;
          stripe_payment_method_id?: string | null;
          extra_charge_alert_at?: string | null;
          extra_charge_alert_detail?: string | null;
          checkout_claim_token?: string | null;
          checkout_claimed_at?: string | null;
          yes_claim_token?: string | null;
          yes_claimed_at?: string | null;
          continue_yes_at?: string | null;
          continue_yes_by?: string | null;
          continue_yes_price_cents?: number | null;
          continue_yes_shown_price?: string | null;
          reminder_21_sent_at?: string | null;
          reminder_3_sent_at?: string | null;
          reminder_21_error?: string | null;
          reminder_3_error?: string | null;
          lock_email_sent_at?: string | null;
          lock_email_error?: string | null;
          deletion_warning_sent_at?: string | null;
          deletion_warning_error?: string | null;
          status?: 'marked' | 'checkout_pending' | 'paid' | 'continued' | 'locked' | 'refunded';
          refunded_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          tenant_id?: string;
          marked_by?: string;
          marked_at?: string;
          plan?: 'starter' | 'business' | null;
          choice?: 'monthly_half' | 'prepaid' | null;
          choice_at?: string | null;
          free_ends_at?: string | null;
          offer_ends_at?: string | null;
          paid_started_at?: string | null;
          first_paid_at?: string | null;
          first_payment_pending_at?: string | null;
          prepaid_checkout_session_id?: string | null;
          prepaid_payment_intent_id?: string | null;
          checkout_session_id?: string | null;
          checkout_session_expires_at?: string | null;
          yes_checkout_session_id?: string | null;
          yes_checkout_session_expires_at?: string | null;
          stripe_subscription_id?: string | null;
          continue_subscription_id?: string | null;
          stripe_schedule_id?: string | null;
          stripe_payment_method_id?: string | null;
          extra_charge_alert_at?: string | null;
          extra_charge_alert_detail?: string | null;
          checkout_claim_token?: string | null;
          checkout_claimed_at?: string | null;
          yes_claim_token?: string | null;
          yes_claimed_at?: string | null;
          continue_yes_at?: string | null;
          continue_yes_by?: string | null;
          continue_yes_price_cents?: number | null;
          continue_yes_shown_price?: string | null;
          reminder_21_sent_at?: string | null;
          reminder_3_sent_at?: string | null;
          reminder_21_error?: string | null;
          reminder_3_error?: string | null;
          lock_email_sent_at?: string | null;
          lock_email_error?: string | null;
          deletion_warning_sent_at?: string | null;
          deletion_warning_error?: string | null;
          status?: 'marked' | 'checkout_pending' | 'paid' | 'continued' | 'locked' | 'refunded';
          refunded_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      launch_program_applications: {
        Row: {
          id: string;
          cycle_month: string;
          business_legal_name: string;
          state_code: string;
          formed_on: string;
          registration_number: string;
          registration_key: string;
          ein: string | null;
          owner_name: string;
          email: string;
          phone: string;
          city: string;
          services: string;
          plans_and_impact: string;
          proof_storage_path: string;
          proof_mime: string;
          proof_byte_size: number;
          status: 'submitted' | 'verified' | 'rejected' | 'winner' | 'alternate';
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          cycle_month: string;
          business_legal_name: string;
          state_code: string;
          formed_on: string;
          registration_number: string;
          registration_key: string;
          ein?: string | null;
          owner_name: string;
          email: string;
          phone: string;
          city: string;
          services: string;
          plans_and_impact: string;
          proof_storage_path: string;
          proof_mime: string;
          proof_byte_size: number;
          status?: 'submitted' | 'verified' | 'rejected' | 'winner' | 'alternate';
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          cycle_month?: string;
          business_legal_name?: string;
          state_code?: string;
          formed_on?: string;
          registration_number?: string;
          registration_key?: string;
          ein?: string | null;
          owner_name?: string;
          email?: string;
          phone?: string;
          city?: string;
          services?: string;
          plans_and_impact?: string;
          proof_storage_path?: string;
          proof_mime?: string;
          proof_byte_size?: number;
          status?: 'submitted' | 'verified' | 'rejected' | 'winner' | 'alternate';
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      launch_program_scores: {
        Row: {
          application_id: string;
          need: number;
          plan_quality: number;
          local_impact: number;
          notes: string | null;
          scored_by: string | null;
          scored_at: string;
        };
        Insert: {
          application_id: string;
          need: number;
          plan_quality: number;
          local_impact: number;
          notes?: string | null;
          scored_by?: string | null;
          scored_at?: string;
        };
        Update: {
          application_id?: string;
          need?: number;
          plan_quality?: number;
          local_impact?: number;
          notes?: string | null;
          scored_by?: string | null;
          scored_at?: string;
        };
        Relationships: [];
      };
      launch_program_awards: {
        Row: {
          id: string;
          application_id: string;
          tenant_id: string;
          coupon_id: string;
          promotion_code_id: string | null;
          promotion_code: string | null;
          stripe_subscription_id: string | null;
          applied_via: 'pending' | 'subscription' | 'promotion_code';
          starts_on: string;
          ends_on: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          application_id: string;
          tenant_id: string;
          coupon_id: string;
          promotion_code_id?: string | null;
          promotion_code?: string | null;
          stripe_subscription_id?: string | null;
          applied_via: 'pending' | 'subscription' | 'promotion_code';
          starts_on: string;
          ends_on: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          application_id?: string;
          tenant_id?: string;
          coupon_id?: string;
          promotion_code_id?: string | null;
          promotion_code?: string | null;
          stripe_subscription_id?: string | null;
          applied_via?: 'pending' | 'subscription' | 'promotion_code';
          starts_on?: string;
          ends_on?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      launch_program_checkins: {
        Row: {
          id: string;
          award_id: string;
          months_after: number;
          jobs_added: number | null;
          customers_served: number | null;
          still_active: boolean;
          still_subscribed: boolean;
          notes: string | null;
          recorded_at: string;
        };
        Insert: {
          id?: string;
          award_id: string;
          months_after: number;
          jobs_added?: number | null;
          customers_served?: number | null;
          still_active: boolean;
          still_subscribed: boolean;
          notes?: string | null;
          recorded_at?: string;
        };
        Update: {
          id?: string;
          award_id?: string;
          months_after?: number;
          jobs_added?: number | null;
          customers_served?: number | null;
          still_active?: boolean;
          still_subscribed?: boolean;
          notes?: string | null;
          recorded_at?: string;
        };
        Relationships: [];
      };
      masquerade_handoff_tokens: {
        Row: {
          id: string;
          token_hash: string;
          admin_user_id: string;
          target_tenant_id: string;
          masquerade_session_id: string;
          expires_at: string;
          used_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          token_hash: string;
          admin_user_id: string;
          target_tenant_id: string;
          masquerade_session_id: string;
          expires_at: string;
          used_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          token_hash?: string;
          admin_user_id?: string;
          target_tenant_id?: string;
          masquerade_session_id?: string;
          expires_at?: string;
          used_at?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'masquerade_handoff_tokens_masquerade_session_id_fkey';
            columns: ['masquerade_session_id'];
            isOneToOne: false;
            referencedRelation: 'masquerade_sessions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'masquerade_handoff_tokens_target_tenant_id_fkey';
            columns: ['target_tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      masquerade_session_actions: {
        Row: {
          id: string;
          tenant_id: string;
          masquerade_session_id: string | null;
          actor_user_id: string | null;
          action: string;
          detail: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          masquerade_session_id?: string | null;
          actor_user_id?: string | null;
          action: string;
          detail?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          masquerade_session_id?: string | null;
          actor_user_id?: string | null;
          action?: string;
          detail?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      tenant_support_access_grants: {
        Row: {
          id: string;
          tenant_id: string;
          granted_by_user_id: string;
          duration_minutes: number;
          granted_at: string;
          expires_at: string;
          revoked_at: string | null;
          revoked_by_user_id: string | null;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          granted_by_user_id: string;
          duration_minutes: number;
          granted_at?: string;
          expires_at: string;
          revoked_at?: string | null;
          revoked_by_user_id?: string | null;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          granted_by_user_id?: string;
          duration_minutes?: number;
          granted_at?: string;
          expires_at?: string;
          revoked_at?: string | null;
          revoked_by_user_id?: string | null;
        };
        Relationships: [];
      };
      masquerade_sessions: {
        Row: {
          id: string;
          admin_user_id: string;
          target_tenant_id: string;
          consent_grant_id: string | null;
          started_at: string;
          ended_at: string | null;
        };
        Insert: {
          id?: string;
          admin_user_id: string;
          target_tenant_id: string;
          consent_grant_id?: string | null;
          started_at?: string;
          ended_at?: string | null;
        };
        Update: {
          id?: string;
          admin_user_id?: string;
          target_tenant_id?: string;
          consent_grant_id?: string | null;
          started_at?: string;
          ended_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'masquerade_sessions_target_tenant_id_fkey';
            columns: ['target_tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      customers: {
        Row: {
          id: string;
          tenant_id: string;
          customer_identity_id: string;
          external_ref: string | null;
          status: string;
          imported_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          customer_identity_id: string;
          external_ref?: string | null;
          status?: string;
          imported_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          customer_identity_id?: string;
          external_ref?: string | null;
          status?: string;
          imported_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'customers_customer_identity_id_fkey';
            columns: ['customer_identity_id'];
            isOneToOne: false;
            referencedRelation: 'customer_identities';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'customers_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      customer_subscriptions: {
        Row: {
          id: string;
          tenant_id: string;
          customer_id: string;
          service_plan_id: string;
          property_id: string | null;
          status: Database['public']['Enums']['tenant_customer_subscription_status'];
          stripe_subscription_id: string | null;
          current_period_start: string | null;
          current_period_end: string | null;
          cancel_at_period_end: boolean;
          billing_cycle_anchor: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          customer_id: string;
          service_plan_id: string;
          property_id?: string | null;
          status?: Database['public']['Enums']['tenant_customer_subscription_status'];
          stripe_subscription_id?: string | null;
          current_period_start?: string | null;
          current_period_end?: string | null;
          cancel_at_period_end?: boolean;
          billing_cycle_anchor?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          customer_id?: string;
          service_plan_id?: string;
          property_id?: string | null;
          status?: Database['public']['Enums']['tenant_customer_subscription_status'];
          stripe_subscription_id?: string | null;
          current_period_start?: string | null;
          current_period_end?: string | null;
          cancel_at_period_end?: boolean;
          billing_cycle_anchor?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'customer_subscriptions_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'customer_subscriptions_service_plan_id_fkey';
            columns: ['service_plan_id'];
            isOneToOne: false;
            referencedRelation: 'service_plans';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'customer_subscriptions_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      subscription_coverage_grants: {
        Row: {
          id: string;
          tenant_id: string;
          customer_subscription_id: string;
          stripe_invoice_id: string | null;
          tenant_invoice_id: string | null;
          period_start: string;
          period_end: string;
          included_cleans: number;
          overage_amount_cents: number | null;
          coverage_ends_on: string | null;
          status: Database['public']['Enums']['subscription_coverage_grant_status'];
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          customer_subscription_id: string;
          stripe_invoice_id?: string | null;
          tenant_invoice_id?: string | null;
          period_start: string;
          period_end: string;
          included_cleans: number;
          overage_amount_cents?: number | null;
          coverage_ends_on?: string | null;
          status?: Database['public']['Enums']['subscription_coverage_grant_status'];
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          customer_subscription_id?: string;
          stripe_invoice_id?: string | null;
          tenant_invoice_id?: string | null;
          period_start?: string;
          period_end?: string;
          included_cleans?: number;
          overage_amount_cents?: number | null;
          coverage_ends_on?: string | null;
          status?: Database['public']['Enums']['subscription_coverage_grant_status'];
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      subscription_coverage_makeups: {
        Row: {
          id: string;
          tenant_id: string;
          customer_subscription_id: string;
          source_visit_id: string | null;
          source_grant_id: string | null;
          consumed_visit_id: string | null;
          dismissed_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          customer_subscription_id: string;
          source_visit_id?: string | null;
          source_grant_id?: string | null;
          consumed_visit_id?: string | null;
          dismissed_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          customer_subscription_id?: string;
          source_visit_id?: string | null;
          source_grant_id?: string | null;
          consumed_visit_id?: string | null;
          dismissed_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      subscription_coverage_forfeits: {
        Row: {
          id: string;
          tenant_id: string;
          customer_subscription_id: string;
          starts_at: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          customer_subscription_id: string;
          starts_at: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          customer_subscription_id?: string;
          starts_at?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      tenant_invoice_payments: {
        Row: {
          id: string;
          tenant_id: string;
          invoice_id: string;
          amount_cents: number;
          method: 'cash' | 'check' | 'zelle' | 'card' | 'ach' | 'other';
          notes: string | null;
          recorded_at: string;
          created_at: string;
          recorded_via: Database['public']['Enums']['tenant_invoice_payment_recorded_via'];
          stripe_checkout_session_id: string | null;
          stripe_payment_intent_id: string | null;
          stripe_charge_id: string | null;
          stripe_balance_transaction_id: string | null;
          gross_amount_cents: number | null;
          stripe_fee_cents: number | null;
          application_fee_cents: number | null;
          net_amount_cents: number | null;
          received_at: string | null;
          received_by_user_id: string | null;
          deposited_at: string | null;
          deposited_by_user_id: string | null;
          check_number: string | null;
          cleared_at: string | null;
          cleared_by_user_id: string | null;
          bounced_at: string | null;
          bounce_reason: string | null;
          zelle_confirmation: string | null;
          stripe_payout_id: string | null;
          is_imported_payment: boolean;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          invoice_id: string;
          amount_cents: number;
          method?: 'cash' | 'check' | 'zelle' | 'card' | 'ach' | 'other';
          notes?: string | null;
          recorded_at?: string;
          created_at?: string;
          recorded_via?: Database['public']['Enums']['tenant_invoice_payment_recorded_via'];
          stripe_checkout_session_id?: string | null;
          stripe_payment_intent_id?: string | null;
          stripe_charge_id?: string | null;
          stripe_balance_transaction_id?: string | null;
          gross_amount_cents?: number | null;
          stripe_fee_cents?: number | null;
          application_fee_cents?: number | null;
          net_amount_cents?: number | null;
          received_at?: string | null;
          received_by_user_id?: string | null;
          deposited_at?: string | null;
          deposited_by_user_id?: string | null;
          check_number?: string | null;
          cleared_at?: string | null;
          cleared_by_user_id?: string | null;
          bounced_at?: string | null;
          bounce_reason?: string | null;
          zelle_confirmation?: string | null;
          stripe_payout_id?: string | null;
          is_imported_payment?: boolean;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          invoice_id?: string;
          amount_cents?: number;
          method?: 'cash' | 'check' | 'zelle' | 'card' | 'ach' | 'other';
          notes?: string | null;
          recorded_at?: string;
          created_at?: string;
          recorded_via?: Database['public']['Enums']['tenant_invoice_payment_recorded_via'];
          stripe_checkout_session_id?: string | null;
          stripe_payment_intent_id?: string | null;
          stripe_charge_id?: string | null;
          stripe_balance_transaction_id?: string | null;
          gross_amount_cents?: number | null;
          stripe_fee_cents?: number | null;
          application_fee_cents?: number | null;
          net_amount_cents?: number | null;
          received_at?: string | null;
          received_by_user_id?: string | null;
          deposited_at?: string | null;
          deposited_by_user_id?: string | null;
          check_number?: string | null;
          cleared_at?: string | null;
          cleared_by_user_id?: string | null;
          bounced_at?: string | null;
          bounce_reason?: string | null;
          zelle_confirmation?: string | null;
          stripe_payout_id?: string | null;
          is_imported_payment?: boolean;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_invoice_payments_invoice_id_fkey';
            columns: ['invoice_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_invoices';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_invoice_payments_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_hiring_applications: {
        Row: {
          id: string;
          tenant_id: string;
          opening_id: string;
          full_name: string | null;
          email: string | null;
          phone_e164: string | null;
          phone_lookup_hash: string | null;
          status: string;
          gate_answers: Json;
          applicant_note: string | null;
          consent_at: string | null;
          consent_version: string | null;
          source: string;
          invite_token: string | null;
          hired_user_id: string | null;
          screened_out_reason: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          opening_id: string;
          full_name?: string | null;
          email?: string | null;
          phone_e164?: string | null;
          phone_lookup_hash?: string | null;
          status?: string;
          gate_answers?: Json;
          applicant_note?: string | null;
          consent_at?: string | null;
          consent_version?: string | null;
          source?: string;
          invite_token?: string | null;
          hired_user_id?: string | null;
          screened_out_reason?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          opening_id?: string;
          full_name?: string | null;
          email?: string | null;
          phone_e164?: string | null;
          phone_lookup_hash?: string | null;
          status?: string;
          gate_answers?: Json;
          applicant_note?: string | null;
          consent_at?: string | null;
          consent_version?: string | null;
          source?: string;
          invite_token?: string | null;
          hired_user_id?: string | null;
          screened_out_reason?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      tenant_hiring_events: {
        Row: {
          id: string;
          tenant_id: string;
          opening_id: string;
          application_id: string | null;
          event_type: string;
          actor_user_id: string | null;
          detail: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          opening_id: string;
          application_id?: string | null;
          event_type: string;
          actor_user_id?: string | null;
          detail?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          opening_id?: string;
          application_id?: string | null;
          event_type?: string;
          actor_user_id?: string | null;
          detail?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      tenant_hiring_openings: {
        Row: {
          id: string;
          tenant_id: string;
          slug: string;
          title: string;
          kind: string;
          status: string;
          pay_text: string;
          schedule_text: string;
          area_text: string;
          interview_kind: string;
          confirm_window_minutes: number;
          require_transportation: boolean;
          require_accepts_pay: boolean;
          require_accepts_schedule: boolean;
          require_background_check_willing: boolean;
          require_work_authorized: boolean;
          closed_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          slug: string;
          title: string;
          kind: string;
          status?: string;
          pay_text?: string;
          schedule_text?: string;
          area_text?: string;
          interview_kind?: string;
          confirm_window_minutes?: number;
          require_transportation?: boolean;
          require_accepts_pay?: boolean;
          require_accepts_schedule?: boolean;
          require_background_check_willing?: boolean;
          require_work_authorized?: boolean;
          closed_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          slug?: string;
          title?: string;
          kind?: string;
          status?: string;
          pay_text?: string;
          schedule_text?: string;
          area_text?: string;
          interview_kind?: string;
          confirm_window_minutes?: number;
          require_transportation?: boolean;
          require_accepts_pay?: boolean;
          require_accepts_schedule?: boolean;
          require_background_check_willing?: boolean;
          require_work_authorized?: boolean;
          closed_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      tenant_hiring_slots: {
        Row: {
          id: string;
          tenant_id: string;
          opening_id: string;
          starts_at: string;
          duration_minutes: number;
          meeting_text: string;
          held_by_application_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          opening_id: string;
          starts_at: string;
          duration_minutes?: number;
          meeting_text?: string;
          held_by_application_id?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          opening_id?: string;
          starts_at?: string;
          duration_minutes?: number;
          meeting_text?: string;
          held_by_application_id?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      tenant_hiring_shadows: {
        Row: {
          id: string;
          tenant_id: string;
          application_id: string;
          slot_id: string;
          visit_id: string | null;
          accompanied_by_user_id: string | null;
          meeting_text: string;
          customer_site: boolean;
          background_check_attested_at: string | null;
          background_check_attested_by: string | null;
          agreed_duration_minutes: number | null;
          agreed_pay_cents: number | null;
          outcome: string;
          outcome_recorded_at: string | null;
          outcome_recorded_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          application_id: string;
          slot_id: string;
          visit_id?: string | null;
          accompanied_by_user_id?: string | null;
          meeting_text?: string;
          customer_site?: boolean;
          background_check_attested_at?: string | null;
          background_check_attested_by?: string | null;
          agreed_duration_minutes?: number | null;
          agreed_pay_cents?: number | null;
          outcome?: string;
          outcome_recorded_at?: string | null;
          outcome_recorded_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          application_id?: string;
          slot_id?: string;
          visit_id?: string | null;
          accompanied_by_user_id?: string | null;
          meeting_text?: string;
          customer_site?: boolean;
          background_check_attested_at?: string | null;
          background_check_attested_by?: string | null;
          agreed_duration_minutes?: number | null;
          agreed_pay_cents?: number | null;
          outcome?: string;
          outcome_recorded_at?: string | null;
          outcome_recorded_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      tenant_hiring_submit_attempts: {
        Row: {
          id: string;
          tenant_id: string;
          opening_id: string;
          ip_hash: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          opening_id: string;
          ip_hash: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          opening_id?: string;
          ip_hash?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      tenant_hiring_tokens: {
        Row: {
          id: string;
          tenant_id: string;
          application_id: string;
          token_hash: string;
          purpose: string;
          expires_at: string;
          used_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          application_id: string;
          token_hash: string;
          purpose: string;
          expires_at: string;
          used_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          application_id?: string;
          token_hash?: string;
          purpose?: string;
          expires_at?: string;
          used_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      tenant_invoices: {
        Row: {
          id: string;
          tenant_id: string;
          customer_id: string;
          visit_id: string | null;
          location_id: string | null;
          quote_id: string | null;
          property_id: string | null;
          title: string;
          status: 'draft' | 'open' | 'paid' | 'void';
          currency: string;
          amount_cents: number;
          amount_paid_cents: number;
          due_date: string | null;
          notes: string | null;
          created_at: string;
          updated_at: string;
          source: Database['public']['Enums']['tenant_invoice_source'];
          stripe_invoice_id: string | null;
          stripe_subscription_id: string | null;
          stripe_customer_id: string | null;
          hosted_invoice_url: string | null;
          invoice_pdf_url: string | null;
          billing_period_start: string | null;
          billing_period_end: string | null;
          last_payment_error: string | null;
          applied_promotion_id: string | null;
          applied_promo_code: string | null;
          promo_discount_cents: number;
          wallet_credit_applied_cents: number;
          line_items: Json | null;
          imported_invoice_id: string | null;
          imported_source: string | null;
          imported_at: string | null;
          imported_tax_cents: number | null;
          imported_discount_cents: number | null;
          imported_reminders_enabled: boolean;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          customer_id: string;
          visit_id?: string | null;
          location_id?: string | null;
          quote_id?: string | null;
          property_id?: string | null;
          title?: string;
          status?: 'draft' | 'open' | 'paid' | 'void';
          currency?: string;
          amount_cents: number;
          amount_paid_cents?: number;
          due_date?: string | null;
          notes?: string | null;
          line_items?: Json | null;
          created_at?: string;
          updated_at?: string;
          source?: Database['public']['Enums']['tenant_invoice_source'];
          stripe_invoice_id?: string | null;
          stripe_subscription_id?: string | null;
          stripe_customer_id?: string | null;
          hosted_invoice_url?: string | null;
          invoice_pdf_url?: string | null;
          billing_period_start?: string | null;
          billing_period_end?: string | null;
          last_payment_error?: string | null;
          applied_promotion_id?: string | null;
          applied_promo_code?: string | null;
          promo_discount_cents?: number;
          wallet_credit_applied_cents?: number;
          imported_invoice_id?: string | null;
          imported_source?: string | null;
          imported_at?: string | null;
          imported_tax_cents?: number | null;
          imported_discount_cents?: number | null;
          imported_reminders_enabled?: boolean;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          customer_id?: string;
          visit_id?: string | null;
          location_id?: string | null;
          quote_id?: string | null;
          property_id?: string | null;
          title?: string;
          status?: 'draft' | 'open' | 'paid' | 'void';
          currency?: string;
          amount_cents?: number;
          amount_paid_cents?: number;
          due_date?: string | null;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
          source?: Database['public']['Enums']['tenant_invoice_source'];
          stripe_invoice_id?: string | null;
          stripe_subscription_id?: string | null;
          stripe_customer_id?: string | null;
          hosted_invoice_url?: string | null;
          invoice_pdf_url?: string | null;
          billing_period_start?: string | null;
          billing_period_end?: string | null;
          last_payment_error?: string | null;
          applied_promotion_id?: string | null;
          applied_promo_code?: string | null;
          promo_discount_cents?: number;
          wallet_credit_applied_cents?: number;
          line_items?: Json | null;
          imported_invoice_id?: string | null;
          imported_source?: string | null;
          imported_at?: string | null;
          imported_tax_cents?: number | null;
          imported_discount_cents?: number | null;
          imported_reminders_enabled?: boolean;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_invoices_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_invoices_property_id_fkey';
            columns: ['property_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_customer_properties';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_invoices_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      sent_webhook_events: {
        Row: {
          webhook_id: string;
          created_at: string;
        };
        Insert: {
          webhook_id: string;
          created_at?: string;
        };
        Update: {
          webhook_id?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      stripe_webhook_events: {
        Row: {
          id: string;
          stripe_event_id: string;
          event_type: string;
          livemode: boolean;
          received_at: string;
          processed_at: string | null;
        };
        Insert: {
          id?: string;
          stripe_event_id: string;
          event_type: string;
          livemode?: boolean;
          received_at?: string;
          processed_at?: string | null;
        };
        Update: {
          id?: string;
          stripe_event_id?: string;
          event_type?: string;
          livemode?: boolean;
          received_at?: string;
          processed_at?: string | null;
        };
        Relationships: [];
      };
      tenant_billing_accounts: {
        Row: {
          id: string;
          tenant_id: string;
          status: 'trialing' | 'active' | 'past_due' | 'canceled';
          trial_started_at: string | null;
          trial_ends_at: string | null;
          activated_at: string | null;
          canceled_at: string | null;
          stripe_customer_id: string | null;
          stripe_subscription_id: string | null;
          stripe_subscription_status: string | null;
          platform_plan: 'starter' | 'pro' | 'business' | null;
          billing_interval: 'month' | 'year' | null;
          trial_ending_reminder_sent_at: string | null;
          admin_granted_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          status?: 'trialing' | 'active' | 'past_due' | 'canceled';
          trial_started_at?: string | null;
          trial_ends_at?: string | null;
          activated_at?: string | null;
          canceled_at?: string | null;
          stripe_customer_id?: string | null;
          stripe_subscription_id?: string | null;
          stripe_subscription_status?: string | null;
          platform_plan?: 'starter' | 'pro' | 'business' | null;
          billing_interval?: 'month' | 'year' | null;
          trial_ending_reminder_sent_at?: string | null;
          admin_granted_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          status?: 'trialing' | 'active' | 'past_due' | 'canceled';
          trial_started_at?: string | null;
          trial_ends_at?: string | null;
          activated_at?: string | null;
          canceled_at?: string | null;
          stripe_customer_id?: string | null;
          stripe_subscription_id?: string | null;
          stripe_subscription_status?: string | null;
          platform_plan?: 'starter' | 'pro' | 'business' | null;
          billing_interval?: 'month' | 'year' | null;
          trial_ending_reminder_sent_at?: string | null;
          admin_granted_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_billing_accounts_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: true;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_text_pack_ledger: {
        Row: {
          id: string;
          tenant_id: string;
          segments: number;
          kind: string;
          stripe_checkout_session_id: string | null;
          pack_key: string | null;
          amount_cents: number | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          segments: number;
          kind: string;
          stripe_checkout_session_id?: string | null;
          pack_key?: string | null;
          amount_cents?: number | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          segments?: number;
          kind?: string;
          stripe_checkout_session_id?: string | null;
          pack_key?: string | null;
          amount_cents?: number | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_text_pack_ledger_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_memberships: {
        Row: {
          id: string;
          tenant_id: string;
          user_id: string;
          role: 'owner' | 'admin' | 'employee' | 'viewer';
          role_id: string | null;
          is_active: boolean;
          exclude_from_job_schedule: boolean;
          exclude_from_consultation_schedule: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          user_id: string;
          role: 'owner' | 'admin' | 'employee' | 'viewer';
          role_id?: string | null;
          is_active?: boolean;
          exclude_from_job_schedule?: boolean;
          exclude_from_consultation_schedule?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          user_id?: string;
          role?: 'owner' | 'admin' | 'employee' | 'viewer';
          role_id?: string | null;
          is_active?: boolean;
          exclude_from_job_schedule?: boolean;
          exclude_from_consultation_schedule?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_memberships_role_id_fkey';
            columns: ['role_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_roles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_memberships_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_role_permissions: {
        Row: {
          role_id: string;
          permission_key: string;
        };
        Insert: {
          role_id: string;
          permission_key: string;
        };
        Update: {
          role_id?: string;
          permission_key?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_role_permissions_role_id_fkey';
            columns: ['role_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_roles';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_roles: {
        Row: {
          id: string;
          tenant_id: string;
          name: string;
          slug: string;
          description: string | null;
          base_role: 'owner' | 'admin' | 'employee' | 'viewer';
          is_system: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          name: string;
          slug: string;
          description?: string | null;
          base_role: 'owner' | 'admin' | 'employee' | 'viewer';
          is_system?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          name?: string;
          slug?: string;
          description?: string | null;
          base_role?: 'owner' | 'admin' | 'employee' | 'viewer';
          is_system?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_roles_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_member_schedule_profiles: {
        Row: {
          tenant_id: string;
          user_id: string;
          use_tenant_default: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          tenant_id: string;
          user_id: string;
          use_tenant_default?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          tenant_id?: string;
          user_id?: string;
          use_tenant_default?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_member_schedule_profiles_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_member_availability_days: {
        Row: {
          tenant_id: string;
          user_id: string;
          weekday: string;
          starts_at: string;
          ends_at: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          tenant_id: string;
          user_id: string;
          weekday: string;
          starts_at: string;
          ends_at: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          tenant_id?: string;
          user_id?: string;
          weekday?: string;
          starts_at?: string;
          ends_at?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_member_availability_days_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_member_availability_change_requests: {
        Row: {
          id: string;
          tenant_id: string;
          user_id: string;
          status: Database['public']['Enums']['tenant_time_off_status'];
          use_tenant_default: boolean;
          requested_at: string;
          reviewed_at: string | null;
          reviewed_by_user_id: string | null;
          review_note: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          user_id: string;
          status?: Database['public']['Enums']['tenant_time_off_status'];
          use_tenant_default: boolean;
          requested_at?: string;
          reviewed_at?: string | null;
          reviewed_by_user_id?: string | null;
          review_note?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          user_id?: string;
          status?: Database['public']['Enums']['tenant_time_off_status'];
          use_tenant_default?: boolean;
          requested_at?: string;
          reviewed_at?: string | null;
          reviewed_by_user_id?: string | null;
          review_note?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_member_availability_change_requests_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_member_availability_change_request_days: {
        Row: {
          request_id: string;
          weekday: string;
          starts_at: string;
          ends_at: string;
        };
        Insert: {
          request_id: string;
          weekday: string;
          starts_at: string;
          ends_at: string;
        };
        Update: {
          request_id?: string;
          weekday?: string;
          starts_at?: string;
          ends_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_member_availability_change_request_days_request_id_fkey';
            columns: ['request_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_member_availability_change_requests';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_member_scheduling_profiles: {
        Row: {
          tenant_id: string;
          user_id: string;
          skill_tags: string[];
          certification_tags: string[];
          equipment_tags: string[];
          attribute_tags: string[];
          language_codes: string[];
          property_kinds: string[];
          handles_pets: boolean;
          handles_chemical_sensitivity: boolean;
          experience_level: string;
          max_jobs_per_day: number | null;
          max_minutes_per_day: number | null;
          max_drive_minutes: number | null;
          preferred_zone_ids: string[];
          preferred_partner_ids: string[];
          avoid_partner_ids: string[];
          home_address_line1: string | null;
          home_city: string | null;
          home_state: string | null;
          home_postal_code: string | null;
          home_latitude: number | null;
          home_longitude: number | null;
          home_geocode_reason: string | null;
          home_geocode_status: string | null;
          home_geocode_source: string | null;
          home_geocode_accuracy: string | null;
          home_geocoded_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          tenant_id: string;
          user_id: string;
          skill_tags?: string[];
          certification_tags?: string[];
          equipment_tags?: string[];
          attribute_tags?: string[];
          language_codes?: string[];
          property_kinds?: string[];
          handles_pets?: boolean;
          handles_chemical_sensitivity?: boolean;
          experience_level?: string;
          max_jobs_per_day?: number | null;
          max_minutes_per_day?: number | null;
          max_drive_minutes?: number | null;
          preferred_zone_ids?: string[];
          preferred_partner_ids?: string[];
          avoid_partner_ids?: string[];
          home_address_line1?: string | null;
          home_city?: string | null;
          home_state?: string | null;
          home_postal_code?: string | null;
          home_latitude?: number | null;
          home_longitude?: number | null;
          home_geocode_reason?: string | null;
          home_geocode_status?: string | null;
          home_geocode_source?: string | null;
          home_geocode_accuracy?: string | null;
          home_geocoded_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          tenant_id?: string;
          user_id?: string;
          skill_tags?: string[];
          certification_tags?: string[];
          equipment_tags?: string[];
          attribute_tags?: string[];
          language_codes?: string[];
          property_kinds?: string[];
          handles_pets?: boolean;
          handles_chemical_sensitivity?: boolean;
          experience_level?: string;
          max_jobs_per_day?: number | null;
          max_minutes_per_day?: number | null;
          max_drive_minutes?: number | null;
          preferred_zone_ids?: string[];
          preferred_partner_ids?: string[];
          avoid_partner_ids?: string[];
          home_address_line1?: string | null;
          home_city?: string | null;
          home_state?: string | null;
          home_postal_code?: string | null;
          home_latitude?: number | null;
          home_longitude?: number | null;
          home_geocode_reason?: string | null;
          home_geocode_status?: string | null;
          home_geocode_source?: string | null;
          home_geocode_accuracy?: string | null;
          home_geocoded_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_member_scheduling_profiles_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_customer_scheduling_preferences: {
        Row: {
          tenant_id: string;
          customer_id: string;
          preferred_user_ids: string[];
          required_user_ids: string[];
          blocked_user_ids: string[];
          arrival_start: string | null;
          arrival_end: string | null;
          access_start: string | null;
          access_end: string | null;
          pet_in_home: boolean;
          chemical_sensitivity: boolean;
          language_codes: string[];
          required_attribute_tags: string[];
          priority: number;
          required_crew_size: number;
          required_skill_tags: string[];
          required_certification_tags: string[];
          required_equipment_tags: string[];
          requires_key_pickup: boolean;
          preferred_weekdays: string[];
          preferred_time_window: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          tenant_id: string;
          customer_id: string;
          preferred_user_ids?: string[];
          required_user_ids?: string[];
          blocked_user_ids?: string[];
          arrival_start?: string | null;
          arrival_end?: string | null;
          access_start?: string | null;
          access_end?: string | null;
          pet_in_home?: boolean;
          chemical_sensitivity?: boolean;
          language_codes?: string[];
          required_attribute_tags?: string[];
          priority?: number;
          required_crew_size?: number;
          required_skill_tags?: string[];
          required_certification_tags?: string[];
          required_equipment_tags?: string[];
          requires_key_pickup?: boolean;
          preferred_weekdays?: string[];
          preferred_time_window?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          tenant_id?: string;
          customer_id?: string;
          preferred_user_ids?: string[];
          required_user_ids?: string[];
          blocked_user_ids?: string[];
          arrival_start?: string | null;
          arrival_end?: string | null;
          access_start?: string | null;
          access_end?: string | null;
          pet_in_home?: boolean;
          chemical_sensitivity?: boolean;
          language_codes?: string[];
          required_attribute_tags?: string[];
          priority?: number;
          required_crew_size?: number;
          required_skill_tags?: string[];
          required_certification_tags?: string[];
          required_equipment_tags?: string[];
          requires_key_pickup?: boolean;
          preferred_weekdays?: string[];
          preferred_time_window?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_customer_scheduling_preferences_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_member_time_off: {
        Row: {
          id: string;
          tenant_id: string;
          user_id: string;
          starts_at: string;
          ends_at: string;
          status: Database['public']['Enums']['tenant_time_off_status'];
          request_note: string;
          review_note: string | null;
          requested_at: string;
          reviewed_at: string | null;
          reviewed_by_user_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          user_id: string;
          starts_at: string;
          ends_at: string;
          status?: Database['public']['Enums']['tenant_time_off_status'];
          request_note?: string;
          review_note?: string | null;
          requested_at?: string;
          reviewed_at?: string | null;
          reviewed_by_user_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          user_id?: string;
          starts_at?: string;
          ends_at?: string;
          status?: Database['public']['Enums']['tenant_time_off_status'];
          request_note?: string;
          review_note?: string | null;
          requested_at?: string;
          reviewed_at?: string | null;
          reviewed_by_user_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_member_time_off_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_operational_settings: {
        Row: {
          tenant_id: string;
          accepted_quote_schedule_mode: Database['public']['Enums']['accepted_quote_schedule_mode'];
          invoice_expectation: Database['public']['Enums']['tenant_invoice_expectation'];
          allowed_customer_payment_methods: string[];
          email_notify_quote_sent: boolean;
          email_notify_quote_accepted: boolean;
          email_notify_quote_declined: boolean;
          sms_notify_quote_sent: boolean;
          sms_notify_quote_accepted: boolean;
          sms_notify_quote_declined: boolean;
          sms_notify_visit_reminder: boolean;
          email_notify_visit_reminder: boolean;
          email_notify_on_my_way: boolean;
          email_notify_review_request: boolean;
          email_notify_visit_summary: boolean;
          review_request_delay_hours: number;
          review_request_min_days_between: number;
          client_ratings_enabled: boolean;
          client_rating_low_score_threshold: number;
          email_notify_invoice_overdue: boolean;
          sms_notify_invoice_overdue: boolean;
          email_notify_customer_message: boolean;
          email_notify_staff_reply: boolean;
          check_reminder_hold_days: number;
          check_hold_through_deposit: boolean;
          require_consultation_before_quote: boolean;
          consultation_duration_minutes: number;
          consultation_required_fields: string[];
          recurring_starts_after_initial: boolean;
          allow_same_day_initial_recurring: boolean;
          messaging_channels: string[];
          sms_inbound_e164: string | null;
          public_booking_request_enabled: boolean;
          public_booking_mode: Database['public']['Enums']['public_booking_mode'];
          instant_booking_lead_time_hours: number;
          instant_booking_window_days: number;
          instant_booking_buffer_minutes: number;
          instant_booking_slot_step_minutes: number;
          instant_booking_deposit_cents: number;
          instant_booking_collect_card: boolean;
          instant_booking_allow_recurring: boolean;
          instant_booking_allow_weekly: boolean;
          instant_booking_allow_biweekly: boolean;
          instant_booking_allow_monthly: boolean;
          instant_booking_travel_mph: number;
          instant_booking_price_terms: string | null;
          instant_booking_price_terms_version: number;
          instant_booking_authorize_quote: boolean;
          instant_booking_require_photos: boolean;
          instant_booking_min_photos: number;
          instant_booking_approve_large_first_homes: boolean;
          instant_booking_approval_sqft: number | null;
          employees_can_edit_own_hours: boolean;
          employee_hours_require_approval: boolean;
          mileage_reimbursement_enabled: boolean;
          mileage_rate_cents_per_mile: number | null;
          mileage_ask_odometer: boolean;
          mileage_count_commute_to_first: boolean;
          mileage_count_return_home: boolean;
          mileage_count_between_stops: boolean;
          mileage_count_office_legs: boolean;
          service_segment: Database['public']['Enums']['tenant_service_segment'];
          schedule_optimizer_policy: Json;
          allow_passkey_sign_in: boolean;
          mfa_required: boolean;
          mfa_allowed_methods: string[];
          created_at: string;
          updated_at: string;
        };
        Insert: {
          tenant_id: string;
          accepted_quote_schedule_mode?: Database['public']['Enums']['accepted_quote_schedule_mode'];
          invoice_expectation?: Database['public']['Enums']['tenant_invoice_expectation'];
          allowed_customer_payment_methods?: string[];
          email_notify_quote_sent?: boolean;
          email_notify_quote_accepted?: boolean;
          email_notify_quote_declined?: boolean;
          sms_notify_quote_sent?: boolean;
          sms_notify_quote_accepted?: boolean;
          sms_notify_quote_declined?: boolean;
          sms_notify_visit_reminder?: boolean;
          email_notify_visit_reminder?: boolean;
          email_notify_on_my_way?: boolean;
          email_notify_review_request?: boolean;
          email_notify_visit_summary?: boolean;
          review_request_delay_hours?: number;
          review_request_min_days_between?: number;
          client_ratings_enabled?: boolean;
          client_rating_low_score_threshold?: number;
          email_notify_invoice_overdue?: boolean;
          sms_notify_invoice_overdue?: boolean;
          email_notify_customer_message?: boolean;
          email_notify_staff_reply?: boolean;
          check_reminder_hold_days?: number;
          check_hold_through_deposit?: boolean;
          require_consultation_before_quote?: boolean;
          consultation_duration_minutes?: number;
          consultation_required_fields?: string[];
          recurring_starts_after_initial?: boolean;
          allow_same_day_initial_recurring?: boolean;
          messaging_channels?: string[];
          sms_inbound_e164?: string | null;
          public_booking_request_enabled?: boolean;
          public_booking_mode?: Database['public']['Enums']['public_booking_mode'];
          instant_booking_lead_time_hours?: number;
          instant_booking_window_days?: number;
          instant_booking_buffer_minutes?: number;
          instant_booking_slot_step_minutes?: number;
          instant_booking_deposit_cents?: number;
          instant_booking_collect_card?: boolean;
          instant_booking_allow_recurring?: boolean;
          instant_booking_allow_weekly?: boolean;
          instant_booking_allow_biweekly?: boolean;
          instant_booking_allow_monthly?: boolean;
          instant_booking_travel_mph?: number;
          instant_booking_price_terms?: string | null;
          instant_booking_price_terms_version?: number;
          instant_booking_authorize_quote?: boolean;
          instant_booking_require_photos?: boolean;
          instant_booking_min_photos?: number;
          instant_booking_approve_large_first_homes?: boolean;
          instant_booking_approval_sqft?: number | null;
          employees_can_edit_own_hours?: boolean;
          employee_hours_require_approval?: boolean;
          mileage_reimbursement_enabled?: boolean;
          mileage_rate_cents_per_mile?: number | null;
          mileage_ask_odometer?: boolean;
          mileage_count_commute_to_first?: boolean;
          mileage_count_return_home?: boolean;
          mileage_count_between_stops?: boolean;
          mileage_count_office_legs?: boolean;
          service_segment?: Database['public']['Enums']['tenant_service_segment'];
          schedule_optimizer_policy?: Json;
          allow_passkey_sign_in?: boolean;
          mfa_required?: boolean;
          mfa_allowed_methods?: string[];
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          tenant_id?: string;
          accepted_quote_schedule_mode?: Database['public']['Enums']['accepted_quote_schedule_mode'];
          invoice_expectation?: Database['public']['Enums']['tenant_invoice_expectation'];
          allowed_customer_payment_methods?: string[];
          email_notify_quote_sent?: boolean;
          email_notify_quote_accepted?: boolean;
          email_notify_quote_declined?: boolean;
          sms_notify_quote_sent?: boolean;
          sms_notify_quote_accepted?: boolean;
          sms_notify_quote_declined?: boolean;
          sms_notify_visit_reminder?: boolean;
          email_notify_visit_reminder?: boolean;
          email_notify_on_my_way?: boolean;
          email_notify_review_request?: boolean;
          email_notify_visit_summary?: boolean;
          review_request_delay_hours?: number;
          review_request_min_days_between?: number;
          client_ratings_enabled?: boolean;
          client_rating_low_score_threshold?: number;
          email_notify_invoice_overdue?: boolean;
          sms_notify_invoice_overdue?: boolean;
          email_notify_customer_message?: boolean;
          email_notify_staff_reply?: boolean;
          check_reminder_hold_days?: number;
          check_hold_through_deposit?: boolean;
          require_consultation_before_quote?: boolean;
          consultation_duration_minutes?: number;
          consultation_required_fields?: string[];
          recurring_starts_after_initial?: boolean;
          allow_same_day_initial_recurring?: boolean;
          messaging_channels?: string[];
          sms_inbound_e164?: string | null;
          public_booking_request_enabled?: boolean;
          public_booking_mode?: Database['public']['Enums']['public_booking_mode'];
          instant_booking_lead_time_hours?: number;
          instant_booking_window_days?: number;
          instant_booking_buffer_minutes?: number;
          instant_booking_slot_step_minutes?: number;
          instant_booking_deposit_cents?: number;
          instant_booking_collect_card?: boolean;
          instant_booking_allow_recurring?: boolean;
          instant_booking_allow_weekly?: boolean;
          instant_booking_allow_biweekly?: boolean;
          instant_booking_allow_monthly?: boolean;
          instant_booking_travel_mph?: number;
          instant_booking_price_terms?: string | null;
          instant_booking_price_terms_version?: number;
          instant_booking_authorize_quote?: boolean;
          instant_booking_require_photos?: boolean;
          instant_booking_min_photos?: number;
          instant_booking_approve_large_first_homes?: boolean;
          instant_booking_approval_sqft?: number | null;
          employees_can_edit_own_hours?: boolean;
          employee_hours_require_approval?: boolean;
          mileage_reimbursement_enabled?: boolean;
          mileage_rate_cents_per_mile?: number | null;
          mileage_ask_odometer?: boolean;
          mileage_count_commute_to_first?: boolean;
          mileage_count_return_home?: boolean;
          mileage_count_between_stops?: boolean;
          mileage_count_office_legs?: boolean;
          service_segment?: Database['public']['Enums']['tenant_service_segment'];
          schedule_optimizer_policy?: Json;
          allow_passkey_sign_in?: boolean;
          mfa_required?: boolean;
          mfa_allowed_methods?: string[];
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_operational_settings_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: true;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_customer_profiles: {
        Row: {
          id: string;
          tenant_id: string;
          customer_id: string;
          company_name: string | null;
          preferred_contact_method: 'email' | 'phone' | 'sms' | null;
          preferred_payment_method: Database['public']['Enums']['tenant_payment_method'];
          internal_notes: string | null;
          field_notes: string | null;
          marketing_email_opt_in: boolean;
          review_requests_opt_out: boolean;
          instant_booking_allowed: boolean;
          sms_transactional_opt_in: boolean;
          sms_transactional_opt_in_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          customer_id: string;
          company_name?: string | null;
          preferred_contact_method?: 'email' | 'phone' | 'sms' | null;
          preferred_payment_method?: Database['public']['Enums']['tenant_payment_method'];
          internal_notes?: string | null;
          field_notes?: string | null;
          marketing_email_opt_in?: boolean;
          review_requests_opt_out?: boolean;
          instant_booking_allowed?: boolean;
          sms_transactional_opt_in?: boolean;
          sms_transactional_opt_in_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          customer_id?: string;
          company_name?: string | null;
          preferred_contact_method?: 'email' | 'phone' | 'sms' | null;
          preferred_payment_method?: Database['public']['Enums']['tenant_payment_method'];
          internal_notes?: string | null;
          field_notes?: string | null;
          marketing_email_opt_in?: boolean;
          review_requests_opt_out?: boolean;
          instant_booking_allowed?: boolean;
          sms_transactional_opt_in?: boolean;
          sms_transactional_opt_in_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_customer_profiles_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: true;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_customer_profiles_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_customer_properties: {
        Row: {
          id: string;
          tenant_id: string;
          customer_id: string;
          label: string | null;
          property_kind: 'residential' | 'commercial' | 'short_term_rental' | 'other';
          address_line1: string | null;
          address_line2: string | null;
          city: string | null;
          state: string | null;
          postal_code: string | null;
          site_notes: string | null;
          community_name: string | null;
          building_name: string | null;
          latitude: number | null;
          longitude: number | null;
          geocode_reason: string | null;
          geocode_status: string | null;
          geocode_source: string | null;
          geocode_accuracy: string | null;
          geocoded_at: string | null;
          consultation_requested_at: string | null;
          scheduling_override: Json | null;
          required_crew_size: number;
          access_codes_ciphertext: string | null;
          is_primary: boolean;
          bedrooms: number | null;
          bathrooms: number | null;
          sqft: number | null;
          stories: number | null;
          service_zone_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          customer_id: string;
          label?: string | null;
          property_kind?: 'residential' | 'commercial' | 'short_term_rental' | 'other';
          address_line1?: string | null;
          address_line2?: string | null;
          city?: string | null;
          state?: string | null;
          postal_code?: string | null;
          site_notes?: string | null;
          community_name?: string | null;
          building_name?: string | null;
          latitude?: number | null;
          longitude?: number | null;
          geocode_reason?: string | null;
          geocode_status?: string | null;
          geocode_source?: string | null;
          geocode_accuracy?: string | null;
          geocoded_at?: string | null;
          consultation_requested_at?: string | null;
          scheduling_override?: Json | null;
          required_crew_size?: number;
          access_codes_ciphertext?: string | null;
          is_primary?: boolean;
          bedrooms?: number | null;
          bathrooms?: number | null;
          sqft?: number | null;
          stories?: number | null;
          service_zone_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          customer_id?: string;
          label?: string | null;
          property_kind?: 'residential' | 'commercial' | 'short_term_rental' | 'other';
          address_line1?: string | null;
          address_line2?: string | null;
          city?: string | null;
          state?: string | null;
          postal_code?: string | null;
          site_notes?: string | null;
          community_name?: string | null;
          building_name?: string | null;
          latitude?: number | null;
          longitude?: number | null;
          geocode_reason?: string | null;
          geocode_status?: string | null;
          geocode_source?: string | null;
          geocode_accuracy?: string | null;
          geocoded_at?: string | null;
          consultation_requested_at?: string | null;
          scheduling_override?: Json | null;
          required_crew_size?: number;
          access_codes_ciphertext?: string | null;
          is_primary?: boolean;
          bedrooms?: number | null;
          bathrooms?: number | null;
          sqft?: number | null;
          stories?: number | null;
          service_zone_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_customer_properties_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_customer_properties_service_zone_id_fkey';
            columns: ['service_zone_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_service_zones';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_customer_properties_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_customer_payment_methods: {
        Row: {
          id: string;
          tenant_id: string;
          customer_id: string;
          stripe_payment_method_id: string;
          stripe_customer_id: string;
          brand: string;
          last4: string;
          exp_month: number | null;
          exp_year: number | null;
          is_default: boolean;
          method_type: string;
          bank_name: string | null;
          account_type: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          customer_id: string;
          stripe_payment_method_id: string;
          stripe_customer_id: string;
          brand: string;
          last4: string;
          exp_month?: number | null;
          exp_year?: number | null;
          is_default?: boolean;
          method_type?: string;
          bank_name?: string | null;
          account_type?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          customer_id?: string;
          stripe_payment_method_id?: string;
          stripe_customer_id?: string;
          brand?: string;
          last4?: string;
          exp_month?: number | null;
          exp_year?: number | null;
          is_default?: boolean;
          method_type?: string;
          bank_name?: string | null;
          account_type?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_customer_payment_methods_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_customer_payment_methods_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_customer_stripe_customers: {
        Row: {
          tenant_id: string;
          customer_id: string;
          stripe_customer_id: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          tenant_id: string;
          customer_id: string;
          stripe_customer_id: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          tenant_id?: string;
          customer_id?: string;
          stripe_customer_id?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_customer_stripe_customers_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_customer_stripe_customers_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_customer_wallet_transactions: {
        Row: {
          id: string;
          tenant_id: string;
          customer_id: string;
          kind: Database['public']['Enums']['tenant_customer_wallet_transaction_kind'];
          amount_cents: number;
          balance_after_cents: number;
          promotion_id: string | null;
          promotion_redemption_id: string | null;
          quote_id: string | null;
          note: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          customer_id: string;
          kind: Database['public']['Enums']['tenant_customer_wallet_transaction_kind'];
          amount_cents: number;
          balance_after_cents: number;
          promotion_id?: string | null;
          promotion_redemption_id?: string | null;
          quote_id?: string | null;
          note?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          customer_id?: string;
          kind?: Database['public']['Enums']['tenant_customer_wallet_transaction_kind'];
          amount_cents?: number;
          balance_after_cents?: number;
          promotion_id?: string | null;
          promotion_redemption_id?: string | null;
          quote_id?: string | null;
          note?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      tenant_customer_wallets: {
        Row: {
          tenant_id: string;
          customer_id: string;
          balance_cents: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          tenant_id: string;
          customer_id: string;
          balance_cents?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          tenant_id?: string;
          customer_id?: string;
          balance_cents?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      tenant_onboarding_profiles: {
        Row: {
          id: string;
          tenant_id: string;
          company_email: string | null;
          company_phone: string | null;
          company_website: string | null;
          service_area: string | null;
          team_size: string | null;
          business_type: string | null;
          referral_source: string | null;
          owner_first_name: string | null;
          owner_last_name: string | null;
          owner_name: string | null;
          owner_email: string | null;
          owner_phone: string | null;
          checklist_dismissed_at: string | null;
          checklist_snoozed_until: string | null;
          checklist_completed_at: string | null;
          checklist_optional_skips: string[];
          checklist_completion_acknowledged_at: string | null;
          survey_dismissed_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          company_email?: string | null;
          company_phone?: string | null;
          company_website?: string | null;
          service_area?: string | null;
          team_size?: string | null;
          business_type?: string | null;
          referral_source?: string | null;
          owner_first_name?: string | null;
          owner_last_name?: string | null;
          owner_name?: string | null;
          owner_email?: string | null;
          owner_phone?: string | null;
          checklist_dismissed_at?: string | null;
          checklist_snoozed_until?: string | null;
          checklist_completed_at?: string | null;
          checklist_optional_skips?: string[];
          checklist_completion_acknowledged_at?: string | null;
          survey_dismissed_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          company_email?: string | null;
          company_phone?: string | null;
          company_website?: string | null;
          service_area?: string | null;
          team_size?: string | null;
          business_type?: string | null;
          referral_source?: string | null;
          owner_first_name?: string | null;
          owner_last_name?: string | null;
          owner_name?: string | null;
          owner_email?: string | null;
          owner_phone?: string | null;
          checklist_dismissed_at?: string | null;
          checklist_snoozed_until?: string | null;
          checklist_completed_at?: string | null;
          checklist_optional_skips?: string[];
          checklist_completion_acknowledged_at?: string | null;
          survey_dismissed_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_onboarding_profiles_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: true;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_promotion_redemptions: {
        Row: {
          id: string;
          tenant_id: string;
          promotion_id: string;
          customer_id: string;
          quote_id: string | null;
          invoice_id: string | null;
          status: Database['public']['Enums']['tenant_promotion_redemption_status'];
          amount_applied_cents: number;
          redeemed_at: string;
          completed_at: string | null;
          voided_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          promotion_id: string;
          customer_id: string;
          quote_id?: string | null;
          invoice_id?: string | null;
          status?: Database['public']['Enums']['tenant_promotion_redemption_status'];
          amount_applied_cents?: number;
          redeemed_at?: string;
          completed_at?: string | null;
          voided_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          promotion_id?: string;
          customer_id?: string;
          quote_id?: string | null;
          invoice_id?: string | null;
          status?: Database['public']['Enums']['tenant_promotion_redemption_status'];
          amount_applied_cents?: number;
          redeemed_at?: string;
          completed_at?: string | null;
          voided_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      tenant_promotions: {
        Row: {
          id: string;
          tenant_id: string;
          name: string;
          code: string;
          promotion_type: Database['public']['Enums']['tenant_promotion_type'];
          promotion_value: number;
          usage_type: Database['public']['Enums']['tenant_promotion_usage_type'];
          max_redemptions: number | null;
          max_redemptions_per_customer: number;
          min_purchase_cents: number | null;
          valid_from: string | null;
          valid_until: string | null;
          is_active: boolean;
          is_referral_only: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          name: string;
          code: string;
          promotion_type: Database['public']['Enums']['tenant_promotion_type'];
          promotion_value?: number;
          usage_type?: Database['public']['Enums']['tenant_promotion_usage_type'];
          max_redemptions?: number | null;
          max_redemptions_per_customer?: number;
          min_purchase_cents?: number | null;
          valid_from?: string | null;
          valid_until?: string | null;
          is_active?: boolean;
          is_referral_only?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          name?: string;
          code?: string;
          promotion_type?: Database['public']['Enums']['tenant_promotion_type'];
          promotion_value?: number;
          usage_type?: Database['public']['Enums']['tenant_promotion_usage_type'];
          max_redemptions?: number | null;
          max_redemptions_per_customer?: number;
          min_purchase_cents?: number | null;
          valid_from?: string | null;
          valid_until?: string | null;
          is_active?: boolean;
          is_referral_only?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      tenant_referral_programs: {
        Row: {
          tenant_id: string;
          is_enabled: boolean;
          reward_side_mode: Database['public']['Enums']['tenant_referral_reward_side_mode'];
          referrer_promotion_id: string | null;
          referee_promotion_id: string | null;
          click_window_days: number;
          share_headline: string | null;
          terms_text: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          tenant_id: string;
          is_enabled?: boolean;
          reward_side_mode?: Database['public']['Enums']['tenant_referral_reward_side_mode'];
          referrer_promotion_id?: string | null;
          referee_promotion_id?: string | null;
          click_window_days?: number;
          share_headline?: string | null;
          terms_text?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          tenant_id?: string;
          is_enabled?: boolean;
          reward_side_mode?: Database['public']['Enums']['tenant_referral_reward_side_mode'];
          referrer_promotion_id?: string | null;
          referee_promotion_id?: string | null;
          click_window_days?: number;
          share_headline?: string | null;
          terms_text?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      referral_reward_events: {
        Row: {
          id: string;
          tenant_id: string;
          attribution_id: string;
          recipient: Database['public']['Enums']['referral_reward_recipient'];
          customer_id: string;
          promotion_id: string | null;
          amount_applied_cents: number;
          promotion_redemption_id: string | null;
          wallet_transaction_id: string | null;
          clawed_back_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          attribution_id: string;
          recipient: Database['public']['Enums']['referral_reward_recipient'];
          customer_id: string;
          promotion_id?: string | null;
          amount_applied_cents?: number;
          promotion_redemption_id?: string | null;
          wallet_transaction_id?: string | null;
          clawed_back_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          attribution_id?: string;
          recipient?: Database['public']['Enums']['referral_reward_recipient'];
          customer_id?: string;
          promotion_id?: string | null;
          amount_applied_cents?: number;
          promotion_redemption_id?: string | null;
          wallet_transaction_id?: string | null;
          clawed_back_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      referral_attributions: {
        Row: {
          id: string;
          tenant_id: string;
          referral_code_id: string;
          referrer_customer_id: string;
          referee_customer_id: string;
          touch_id: string | null;
          attribution_source: Database['public']['Enums']['referral_attribution_source'];
          status: Database['public']['Enums']['referral_attribution_status'];
          attributed_at: string;
          expires_at: string;
          qualified_at: string | null;
          qualifying_invoice_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          referral_code_id: string;
          referrer_customer_id: string;
          referee_customer_id: string;
          touch_id?: string | null;
          attribution_source?: Database['public']['Enums']['referral_attribution_source'];
          status?: Database['public']['Enums']['referral_attribution_status'];
          attributed_at?: string;
          expires_at: string;
          qualified_at?: string | null;
          qualifying_invoice_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          referral_code_id?: string;
          referrer_customer_id?: string;
          referee_customer_id?: string;
          touch_id?: string | null;
          attribution_source?: Database['public']['Enums']['referral_attribution_source'];
          status?: Database['public']['Enums']['referral_attribution_status'];
          attributed_at?: string;
          expires_at?: string;
          qualified_at?: string | null;
          qualifying_invoice_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      referral_touches: {
        Row: {
          id: string;
          tenant_id: string;
          referral_code_id: string;
          landing_path: string | null;
          client_ip: string | null;
          user_agent: string | null;
          touched_at: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          referral_code_id: string;
          landing_path?: string | null;
          client_ip?: string | null;
          user_agent?: string | null;
          touched_at?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          referral_code_id?: string;
          landing_path?: string | null;
          client_ip?: string | null;
          user_agent?: string | null;
          touched_at?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      customer_referral_codes: {
        Row: {
          id: string;
          tenant_id: string;
          customer_id: string;
          code: string;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          customer_id: string;
          code: string;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          customer_id?: string;
          code?: string;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      tenant_quote_acceptance_snapshots: {
        Row: {
          id: string;
          quote_id: string;
          tenant_id: string;
          captured_at: string;
          payload: Json;
        };
        Insert: {
          id?: string;
          quote_id: string;
          tenant_id?: string;
          captured_at?: string;
          payload: Json;
        };
        Update: {
          id?: string;
          quote_id?: string;
          tenant_id?: string;
          captured_at?: string;
          payload?: Json;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_quote_acceptance_snapshots_quote_id_fkey';
            columns: ['quote_id'];
            isOneToOne: true;
            referencedRelation: 'tenant_quotes';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_quote_acceptance_snapshots_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_quote_acceptance_e_signatures: {
        Row: {
          quote_id: string;
          tenant_id: string;
          signer_auth_user_id: string | null;
          signature_kind: Database['public']['Enums']['quote_acceptance_signature_kind'];
          typed_full_name: string | null;
          drawn_png_base64: string | null;
          client_ip: string | null;
          user_agent: string | null;
          preferred_payment_method: Database['public']['Enums']['tenant_payment_method'] | null;
          created_at: string;
        };
        Insert: {
          quote_id: string;
          tenant_id?: string;
          signer_auth_user_id?: string | null;
          signature_kind: Database['public']['Enums']['quote_acceptance_signature_kind'];
          typed_full_name?: string | null;
          drawn_png_base64?: string | null;
          client_ip?: string | null;
          user_agent?: string | null;
          preferred_payment_method?: Database['public']['Enums']['tenant_payment_method'] | null;
          created_at?: string;
        };
        Update: {
          quote_id?: string;
          tenant_id?: string;
          signer_auth_user_id?: string | null;
          signature_kind?: Database['public']['Enums']['quote_acceptance_signature_kind'];
          typed_full_name?: string | null;
          drawn_png_base64?: string | null;
          client_ip?: string | null;
          user_agent?: string | null;
          preferred_payment_method?: Database['public']['Enums']['tenant_payment_method'] | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_quote_acceptance_e_signatures_quote_id_fkey';
            columns: ['quote_id'];
            isOneToOne: true;
            referencedRelation: 'tenant_quotes';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_quote_acceptance_e_signatures_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_quote_line_items: {
        Row: {
          id: string;
          quote_id: string;
          tenant_id: string;
          sort_order: number;
          service_label: string;
          display_title: string | null;
          frequency: Database['public']['Enums']['quote_line_frequency'];
          frequency_detail: string | null;
          amount_cents: number;
          line_discount_kind: Database['public']['Enums']['quote_line_discount_kind'];
          line_discount_value: number;
          pricing_method: Database['public']['Enums']['quote_line_pricing_method'];
          estimated_hours: number | null;
          auto_schedule_on_accept: boolean;
          auto_schedule_visit_count: number | null;
          service_template_id: string | null;
          sqft_rate_cents: number | null;
          billable_sqft: number | null;
          bid_visits: number | null;
          bid_period: string;
          production_sqft_per_hour: number | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          quote_id: string;
          tenant_id?: string;
          sort_order?: number;
          service_label: string;
          display_title?: string | null;
          frequency?: Database['public']['Enums']['quote_line_frequency'];
          frequency_detail?: string | null;
          amount_cents: number;
          line_discount_kind?: Database['public']['Enums']['quote_line_discount_kind'];
          line_discount_value?: number;
          pricing_method?: Database['public']['Enums']['quote_line_pricing_method'];
          estimated_hours?: number | null;
          auto_schedule_on_accept?: boolean;
          auto_schedule_visit_count?: number | null;
          service_template_id?: string | null;
          sqft_rate_cents?: number | null;
          billable_sqft?: number | null;
          bid_visits?: number | null;
          bid_period?: string;
          production_sqft_per_hour?: number | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          quote_id?: string;
          tenant_id?: string;
          sort_order?: number;
          service_label?: string;
          display_title?: string | null;
          frequency?: Database['public']['Enums']['quote_line_frequency'];
          frequency_detail?: string | null;
          amount_cents?: number;
          line_discount_kind?: Database['public']['Enums']['quote_line_discount_kind'];
          line_discount_value?: number;
          pricing_method?: Database['public']['Enums']['quote_line_pricing_method'];
          estimated_hours?: number | null;
          auto_schedule_on_accept?: boolean;
          auto_schedule_visit_count?: number | null;
          service_template_id?: string | null;
          sqft_rate_cents?: number | null;
          billable_sqft?: number | null;
          bid_visits?: number | null;
          bid_period?: string;
          production_sqft_per_hour?: number | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_quote_line_items_quote_id_fkey';
            columns: ['quote_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_quotes';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_quote_line_items_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_service_templates: {
        Row: {
          id: string;
          tenant_id: string;
          kind: Database['public']['Enums']['tenant_service_template_kind'];
          name: string;
          service_label: string | null;
          amount_cents: number | null;
          frequency: Database['public']['Enums']['quote_line_frequency'] | null;
          frequency_detail: string | null;
          pricing_method: Database['public']['Enums']['quote_line_pricing_method'];
          estimated_hours: number | null;
          scope_template_id: string | null;
          scope_inclusions: Json;
          scope_exclusions: string | null;
          job_type: Database['public']['Enums']['customer_property_kind'] | null;
          sort_order: number;
          is_active: boolean;
          is_system_default: boolean;
          schedule_role: Database['public']['Enums']['service_template_schedule_role'];
          default_crew_size: number;
          checklist_items: Json;
          consultation_checklist_items: Json;
          description: string | null;
          imported_service_id: string | null;
          imported_service_source: string | null;
          imported_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          kind: Database['public']['Enums']['tenant_service_template_kind'];
          name: string;
          service_label?: string | null;
          amount_cents?: number | null;
          frequency?: Database['public']['Enums']['quote_line_frequency'] | null;
          frequency_detail?: string | null;
          pricing_method?: Database['public']['Enums']['quote_line_pricing_method'];
          estimated_hours?: number | null;
          scope_template_id?: string | null;
          scope_inclusions?: Json;
          scope_exclusions?: string | null;
          job_type?: Database['public']['Enums']['customer_property_kind'] | null;
          sort_order?: number;
          is_active?: boolean;
          is_system_default?: boolean;
          schedule_role?: Database['public']['Enums']['service_template_schedule_role'];
          default_crew_size?: number;
          checklist_items?: Json;
          consultation_checklist_items?: Json;
          description?: string | null;
          imported_service_id?: string | null;
          imported_service_source?: string | null;
          imported_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          kind?: Database['public']['Enums']['tenant_service_template_kind'];
          name?: string;
          service_label?: string | null;
          amount_cents?: number | null;
          frequency?: Database['public']['Enums']['quote_line_frequency'] | null;
          frequency_detail?: string | null;
          pricing_method?: Database['public']['Enums']['quote_line_pricing_method'];
          estimated_hours?: number | null;
          scope_template_id?: string | null;
          scope_inclusions?: Json;
          scope_exclusions?: string | null;
          job_type?: Database['public']['Enums']['customer_property_kind'] | null;
          sort_order?: number;
          is_active?: boolean;
          is_system_default?: boolean;
          schedule_role?: Database['public']['Enums']['service_template_schedule_role'];
          default_crew_size?: number;
          checklist_items?: Json;
          consultation_checklist_items?: Json;
          description?: string | null;
          imported_service_id?: string | null;
          imported_service_source?: string | null;
          imported_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_service_templates_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_quote_channel_sends: {
        Row: {
          tenant_id: string;
          idempotency_key: string;
          channel: string;
          state: string;
          owner_token: string;
          provider_key: string;
          lease_expires_at: string;
          updated_at: string;
        };
        Insert: {
          tenant_id: string;
          idempotency_key: string;
          channel: string;
          state: string;
          owner_token: string;
          provider_key: string;
          lease_expires_at: string;
          updated_at?: string;
        };
        Update: {
          tenant_id?: string;
          idempotency_key?: string;
          channel?: string;
          state?: string;
          owner_token?: string;
          provider_key?: string;
          lease_expires_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_quote_channel_sends_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_quote_channel_sends_request_fkey';
            columns: ['tenant_id', 'idempotency_key'];
            isOneToOne: false;
            referencedRelation: 'tenant_quote_create_requests';
            referencedColumns: ['tenant_id', 'idempotency_key'];
          },
        ];
      };
      tenant_quote_create_requests: {
        Row: {
          tenant_id: string;
          idempotency_key: string;
          quote_id: string | null;
          follow_ups: Json;
          created_at: string;
        };
        Insert: {
          tenant_id: string;
          idempotency_key: string;
          quote_id?: string | null;
          follow_ups?: Json;
          created_at?: string;
        };
        Update: {
          tenant_id?: string;
          idempotency_key?: string;
          quote_id?: string | null;
          follow_ups?: Json;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_quote_create_requests_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_quote_create_requests_quote_id_fkey';
            columns: ['quote_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_quotes';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_quote_pipeline_stages: {
        Row: {
          id: string;
          tenant_id: string;
          name: string;
          sort_order: number;
          is_hidden: boolean;
          is_system: boolean;
          system_status: Database['public']['Enums']['quote_status'] | null;
          on_enter_status: Database['public']['Enums']['quote_status'] | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          name: string;
          sort_order: number;
          is_hidden?: boolean;
          is_system?: boolean;
          system_status?: Database['public']['Enums']['quote_status'] | null;
          on_enter_status?: Database['public']['Enums']['quote_status'] | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          name?: string;
          sort_order?: number;
          is_hidden?: boolean;
          is_system?: boolean;
          system_status?: Database['public']['Enums']['quote_status'] | null;
          on_enter_status?: Database['public']['Enums']['quote_status'] | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_quote_pipeline_stages_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_quotes: {
        Row: {
          id: string;
          tenant_id: string;
          customer_id: string;
          property_id: string | null;
          title: string;
          status: 'draft' | 'sent' | 'accepted' | 'declined' | 'expired';
          amount_cents: number | null;
          currency: string;
          tax_mode: Database['public']['Enums']['quote_tax_mode'];
          tax_rate_bps: number;
          quote_discount_kind: Database['public']['Enums']['quote_discount_kind'];
          quote_discount_value: number;
          notes: string | null;
          valid_until: string | null;
          job_type: Database['public']['Enums']['customer_property_kind'] | null;
          scope_snapshot: Json;
          property_snapshot: Json;
          internal_notes: string | null;
          required_crew_size: number;
          quote_group_id: string;
          version_number: number;
          version_reason: string | null;
          supersedes_quote_id: string | null;
          superseded_by_quote_id: string | null;
          accepted_at: string | null;
          is_locked: boolean;
          applied_promotion_id: string | null;
          applied_promo_code: string | null;
          wallet_credit_applied_cents: number;
          pipeline_stage_id: string;
          imported_quote_id: string | null;
          imported_source: string | null;
          imported_at: string | null;
          imported_tax_cents: number | null;
          imported_discount_cents: number | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          customer_id: string;
          property_id?: string | null;
          title: string;
          status?: 'draft' | 'sent' | 'accepted' | 'declined' | 'expired';
          amount_cents?: number | null;
          currency?: string;
          tax_mode?: Database['public']['Enums']['quote_tax_mode'];
          tax_rate_bps?: number;
          quote_discount_kind?: Database['public']['Enums']['quote_discount_kind'];
          quote_discount_value?: number;
          notes?: string | null;
          valid_until?: string | null;
          job_type?: Database['public']['Enums']['customer_property_kind'] | null;
          scope_snapshot?: Json;
          property_snapshot?: Json;
          internal_notes?: string | null;
          required_crew_size?: number;
          quote_group_id?: string;
          version_number?: number;
          version_reason?: string | null;
          supersedes_quote_id?: string | null;
          superseded_by_quote_id?: string | null;
          accepted_at?: string | null;
          is_locked?: boolean;
          applied_promotion_id?: string | null;
          applied_promo_code?: string | null;
          wallet_credit_applied_cents?: number;
          pipeline_stage_id?: string;
          imported_quote_id?: string | null;
          imported_source?: string | null;
          imported_at?: string | null;
          imported_tax_cents?: number | null;
          imported_discount_cents?: number | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          customer_id?: string;
          property_id?: string | null;
          title?: string;
          status?: 'draft' | 'sent' | 'accepted' | 'declined' | 'expired';
          amount_cents?: number | null;
          currency?: string;
          tax_mode?: Database['public']['Enums']['quote_tax_mode'];
          tax_rate_bps?: number;
          quote_discount_kind?: Database['public']['Enums']['quote_discount_kind'];
          quote_discount_value?: number;
          notes?: string | null;
          valid_until?: string | null;
          job_type?: Database['public']['Enums']['customer_property_kind'] | null;
          scope_snapshot?: Json;
          property_snapshot?: Json;
          internal_notes?: string | null;
          required_crew_size?: number;
          quote_group_id?: string;
          version_number?: number;
          version_reason?: string | null;
          supersedes_quote_id?: string | null;
          superseded_by_quote_id?: string | null;
          accepted_at?: string | null;
          is_locked?: boolean;
          applied_promotion_id?: string | null;
          applied_promo_code?: string | null;
          wallet_credit_applied_cents?: number;
          pipeline_stage_id?: string;
          imported_quote_id?: string | null;
          imported_source?: string | null;
          imported_at?: string | null;
          imported_tax_cents?: number | null;
          imported_discount_cents?: number | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_quotes_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_quotes_property_id_fkey';
            columns: ['property_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_customer_properties';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_quotes_superseded_by_quote_id_fkey';
            columns: ['superseded_by_quote_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_quotes';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_quotes_supersedes_quote_id_fkey';
            columns: ['supersedes_quote_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_quotes';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_quotes_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      service_plans: {
        Row: {
          id: string;
          tenant_id: string;
          name: string;
          description: string | null;
          amount_cents: number;
          currency: string;
          billing_interval: Database['public']['Enums']['service_plan_billing_interval'];
          included_cleans: number | null;
          service_cadence: Database['public']['Enums']['service_plan_cadence'] | null;
          overage_amount_cents: number | null;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          name: string;
          description?: string | null;
          amount_cents: number;
          currency?: string;
          billing_interval?: Database['public']['Enums']['service_plan_billing_interval'];
          included_cleans?: number | null;
          service_cadence?: Database['public']['Enums']['service_plan_cadence'] | null;
          overage_amount_cents?: number | null;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          name?: string;
          description?: string | null;
          amount_cents?: number;
          currency?: string;
          billing_interval?: Database['public']['Enums']['service_plan_billing_interval'];
          included_cleans?: number | null;
          service_cadence?: Database['public']['Enums']['service_plan_cadence'] | null;
          overage_amount_cents?: number | null;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'service_plans_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      recurring_appointment_rules: {
        Row: {
          id: string;
          tenant_id: string;
          customer_id: string;
          property_id: string | null;
          quote_id: string | null;
          expected_amount_cents: number | null;
          title: string;
          rrule_definition: string;
          anchor_starts_at: string;
          visit_duration_minutes: number;
          horizon_days: number;
          is_active: boolean;
          saved_crew_id: string | null;
          external_ref: string | null;
          imported_at: string | null;
          visit_reminders_enabled: boolean;
          import_notes: string | null;
          imported_cleaner_value: string | null;
          imported_employee_ids: string | null;
          imported_cleaner_conflict: boolean;
          imported_roster_ids: string[] | null;
          imported_assignee_user_ids: string[] | null;
          imported_assignment_applied_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          customer_id: string;
          property_id?: string | null;
          quote_id?: string | null;
          expected_amount_cents?: number | null;
          title?: string;
          rrule_definition: string;
          anchor_starts_at: string;
          visit_duration_minutes?: number;
          horizon_days?: number;
          is_active?: boolean;
          saved_crew_id?: string | null;
          external_ref?: string | null;
          imported_at?: string | null;
          visit_reminders_enabled?: boolean;
          import_notes?: string | null;
          imported_cleaner_value?: string | null;
          imported_employee_ids?: string | null;
          imported_cleaner_conflict?: boolean;
          imported_roster_ids?: string[] | null;
          imported_assignee_user_ids?: string[] | null;
          imported_assignment_applied_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          customer_id?: string;
          property_id?: string | null;
          quote_id?: string | null;
          expected_amount_cents?: number | null;
          title?: string;
          rrule_definition?: string;
          anchor_starts_at?: string;
          visit_duration_minutes?: number;
          horizon_days?: number;
          is_active?: boolean;
          saved_crew_id?: string | null;
          external_ref?: string | null;
          imported_at?: string | null;
          visit_reminders_enabled?: boolean;
          import_notes?: string | null;
          imported_cleaner_value?: string | null;
          imported_employee_ids?: string | null;
          imported_cleaner_conflict?: boolean;
          imported_roster_ids?: string[] | null;
          imported_assignee_user_ids?: string[] | null;
          imported_assignment_applied_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'recurring_appointment_rules_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'recurring_appointment_rules_property_id_fkey';
            columns: ['property_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_customer_properties';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'recurring_appointment_rules_saved_crew_id_fkey';
            columns: ['saved_crew_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_crews';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'recurring_appointment_rules_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      recurring_appointment_occurrence_skips: {
        Row: {
          id: string;
          recurring_rule_id: string;
          starts_at: string;
          visit_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          recurring_rule_id: string;
          starts_at: string;
          visit_id?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          recurring_rule_id?: string;
          starts_at?: string;
          visit_id?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'recurring_appointment_occurrence_skips_recurring_rule_id_fkey';
            columns: ['recurring_rule_id'];
            isOneToOne: false;
            referencedRelation: 'recurring_appointment_rules';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'recurring_appointment_occurrence_skips_visit_id_fkey';
            columns: ['visit_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_scheduled_visits';
            referencedColumns: ['id'];
          },
        ];
      };
      visit_reschedule_requests: {
        Row: {
          id: string;
          tenant_id: string;
          customer_id: string;
          visit_id: string;
          status: Database['public']['Enums']['visit_reschedule_request_status'];
          customer_note: string;
          preferred_starts_at: string | null;
          preferred_ends_at: string | null;
          original_starts_at: string | null;
          original_ends_at: string | null;
          applied_starts_at: string | null;
          applied_ends_at: string | null;
          created_at: string;
          updated_at: string;
          resolved_at: string | null;
          resolved_by_user_id: string | null;
          tenant_response_note: string | null;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          customer_id: string;
          visit_id: string;
          status?: Database['public']['Enums']['visit_reschedule_request_status'];
          customer_note?: string;
          preferred_starts_at?: string | null;
          preferred_ends_at?: string | null;
          original_starts_at?: string | null;
          original_ends_at?: string | null;
          applied_starts_at?: string | null;
          applied_ends_at?: string | null;
          created_at?: string;
          updated_at?: string;
          resolved_at?: string | null;
          resolved_by_user_id?: string | null;
          tenant_response_note?: string | null;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          customer_id?: string;
          visit_id?: string;
          status?: Database['public']['Enums']['visit_reschedule_request_status'];
          customer_note?: string;
          preferred_starts_at?: string | null;
          preferred_ends_at?: string | null;
          original_starts_at?: string | null;
          original_ends_at?: string | null;
          applied_starts_at?: string | null;
          applied_ends_at?: string | null;
          created_at?: string;
          updated_at?: string;
          resolved_at?: string | null;
          resolved_by_user_id?: string | null;
          tenant_response_note?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'visit_reschedule_requests_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'visit_reschedule_requests_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'visit_reschedule_requests_visit_id_fkey';
            columns: ['visit_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_scheduled_visits';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_visit_reminder_log: {
        Row: {
          id: string;
          tenant_id: string;
          visit_id: string;
          channel: Database['public']['Enums']['visit_reminder_channel'];
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          visit_id: string;
          channel: Database['public']['Enums']['visit_reminder_channel'];
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          visit_id?: string;
          channel?: Database['public']['Enums']['visit_reminder_channel'];
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_visit_reminder_log_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_visit_reminder_log_visit_id_fkey';
            columns: ['visit_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_scheduled_visits';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_visit_customer_email_log: {
        Row: {
          id: string;
          tenant_id: string;
          visit_id: string;
          kind: Database['public']['Enums']['visit_customer_email_kind'];
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          visit_id: string;
          kind: Database['public']['Enums']['visit_customer_email_kind'];
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          visit_id?: string;
          kind?: Database['public']['Enums']['visit_customer_email_kind'];
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_visit_customer_email_log_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_visit_customer_email_log_visit_id_fkey';
            columns: ['visit_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_scheduled_visits';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_crew_members: {
        Row: {
          crew_id: string;
          membership_id: string;
          tenant_id: string;
          created_at: string;
        };
        Insert: {
          crew_id: string;
          membership_id: string;
          tenant_id: string;
          created_at?: string;
        };
        Update: {
          crew_id?: string;
          membership_id?: string;
          tenant_id?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_crew_members_crew_id_fkey';
            columns: ['crew_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_crews';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_crew_members_membership_id_fkey';
            columns: ['membership_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_memberships';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_crew_members_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_crews: {
        Row: {
          id: string;
          tenant_id: string;
          name: string;
          color: string | null;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          name: string;
          color?: string | null;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          name?: string;
          color?: string | null;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_crews_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_checklist_overrides: {
        Row: {
          id: string;
          tenant_id: string;
          customer_id: string;
          property_id: string | null;
          mode: string;
          items: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          customer_id: string;
          property_id?: string | null;
          mode: string;
          items?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          customer_id?: string;
          property_id?: string | null;
          mode?: string;
          items?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_checklist_overrides_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_checklist_overrides_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_checklist_overrides_property_id_fkey';
            columns: ['property_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_customer_properties';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_visit_checklist_state: {
        Row: {
          id: string;
          tenant_id: string;
          visit_id: string;
          items: Json;
          updated_at: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          visit_id: string;
          items?: Json;
          updated_at?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          visit_id?: string;
          items?: Json;
          updated_at?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_visit_checklist_state_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_visit_checklist_state_visit_id_fkey';
            columns: ['visit_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_scheduled_visits';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_invoice_card_attempts: {
        Row: {
          id: string;
          tenant_id: string;
          invoice_id: string;
          customer_id: string;
          kind: string;
          status: string;
          amount_cents: number;
          currency: string;
          saved_card_id: string | null;
          stripe_payment_method_id: string | null;
          customer_present: boolean | null;
          idempotency_key: string;
          stripe_payment_intent_id: string | null;
          stripe_checkout_session_id: string | null;
          expires_at: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          invoice_id: string;
          customer_id: string;
          kind: string;
          status: string;
          amount_cents: number;
          currency: string;
          saved_card_id?: string | null;
          stripe_payment_method_id?: string | null;
          customer_present?: boolean | null;
          idempotency_key: string;
          stripe_payment_intent_id?: string | null;
          stripe_checkout_session_id?: string | null;
          expires_at: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          invoice_id?: string;
          customer_id?: string;
          kind?: string;
          status?: string;
          amount_cents?: number;
          currency?: string;
          saved_card_id?: string | null;
          stripe_payment_method_id?: string | null;
          customer_present?: boolean | null;
          idempotency_key?: string;
          stripe_payment_intent_id?: string | null;
          stripe_checkout_session_id?: string | null;
          expires_at?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_invoice_card_attempts_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_invoice_card_attempts_invoice_id_fkey';
            columns: ['invoice_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_invoices';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_invoice_card_attempts_saved_card_id_fkey';
            columns: ['saved_card_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_customer_payment_methods';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_invoice_card_attempts_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_invoice_pay_tokens: {
        Row: {
          id: string;
          tenant_id: string;
          invoice_id: string;
          token: string;
          expires_at: string;
          used_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          invoice_id: string;
          token: string;
          expires_at: string;
          used_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          invoice_id?: string;
          token?: string;
          expires_at?: string;
          used_at?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_invoice_pay_tokens_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_invoice_pay_tokens_invoice_id_fkey';
            columns: ['invoice_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_invoices';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_scheduled_visits: {
        Row: {
          id: string;
          tenant_id: string;
          customer_id: string;
          property_id: string | null;
          location_id: string | null;
          quote_id: string | null;
          quote_line_item_id: string | null;
          auto_schedule_sequence: number | null;
          expected_amount_cents: number | null;
          title: string;
          starts_at: string;
          ends_at: string;
          status: 'scheduled' | 'completed' | 'cancelled';
          visit_purpose: Database['public']['Enums']['scheduled_visit_purpose'];
          staffing_status: Database['public']['Enums']['visit_staffing_status'];
          notes: string | null;
          consultation_service_template_id: string | null;
          consultation_intake: Json | null;
          recurring_rule_id: string | null;
          checked_in_at: string | null;
          checked_in_by_user_id: string | null;
          check_in_lat: number | null;
          check_in_lng: number | null;
          check_in_accuracy_m: number | null;
          check_in_location_status:
            Database['public']['Enums']['visit_check_in_location_status'] | null;
          completed_at: string | null;
          completed_by_user_id: string | null;
          route_sequence: number | null;
          completion_payment_collected: boolean | null;
          completion_collected_method: Database['public']['Enums']['tenant_payment_method'] | null;
          completion_check_number: string | null;
          completion_collected_amount_cents: number | null;
          completion_invoice_id: string | null;
          coverage_status: Database['public']['Enums']['visit_coverage_status'] | null;
          coverage_grant_id: string | null;
          coverage_makeup_id: string | null;
          coverage_cancel_party: Database['public']['Enums']['visit_coverage_cancel_party'] | null;
          coverage_addon_invoice_id: string | null;
          schedule_risk: string | null;
          completion_applied_extras: Json | null;
          completion_payment_reference: string | null;
          external_ref: string | null;
          imported_at: string | null;
          visit_reminders_enabled: boolean;
          imported_cleaner_value: string | null;
          imported_employee_ids: string | null;
          imported_cleaner_conflict: boolean;
          imported_roster_ids: string[] | null;
          imported_assignee_user_ids: string[] | null;
          imported_assignment_applied_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          customer_id: string;
          property_id?: string | null;
          quote_id?: string | null;
          quote_line_item_id?: string | null;
          auto_schedule_sequence?: number | null;
          expected_amount_cents?: number | null;
          title?: string;
          starts_at: string;
          ends_at: string;
          status?: 'scheduled' | 'completed' | 'cancelled';
          visit_purpose?: Database['public']['Enums']['scheduled_visit_purpose'];
          staffing_status?: Database['public']['Enums']['visit_staffing_status'];
          notes?: string | null;
          consultation_service_template_id?: string | null;
          consultation_intake?: Json | null;
          recurring_rule_id?: string | null;
          checked_in_at?: string | null;
          checked_in_by_user_id?: string | null;
          check_in_lat?: number | null;
          check_in_lng?: number | null;
          check_in_accuracy_m?: number | null;
          check_in_location_status?:
            Database['public']['Enums']['visit_check_in_location_status'] | null;
          completed_at?: string | null;
          completed_by_user_id?: string | null;
          route_sequence?: number | null;
          completion_payment_collected?: boolean | null;
          completion_collected_method?: Database['public']['Enums']['tenant_payment_method'] | null;
          completion_check_number?: string | null;
          completion_collected_amount_cents?: number | null;
          completion_invoice_id?: string | null;
          coverage_status?: Database['public']['Enums']['visit_coverage_status'] | null;
          coverage_grant_id?: string | null;
          coverage_makeup_id?: string | null;
          coverage_cancel_party?: Database['public']['Enums']['visit_coverage_cancel_party'] | null;
          coverage_addon_invoice_id?: string | null;
          schedule_risk?: string | null;
          completion_applied_extras?: Json | null;
          completion_payment_reference?: string | null;
          external_ref?: string | null;
          imported_at?: string | null;
          visit_reminders_enabled?: boolean;
          imported_cleaner_value?: string | null;
          imported_employee_ids?: string | null;
          imported_cleaner_conflict?: boolean;
          imported_roster_ids?: string[] | null;
          imported_assignee_user_ids?: string[] | null;
          imported_assignment_applied_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          customer_id?: string;
          property_id?: string | null;
          quote_id?: string | null;
          quote_line_item_id?: string | null;
          auto_schedule_sequence?: number | null;
          expected_amount_cents?: number | null;
          title?: string;
          starts_at?: string;
          ends_at?: string;
          status?: 'scheduled' | 'completed' | 'cancelled';
          visit_purpose?: Database['public']['Enums']['scheduled_visit_purpose'];
          staffing_status?: Database['public']['Enums']['visit_staffing_status'];
          notes?: string | null;
          consultation_service_template_id?: string | null;
          consultation_intake?: Json | null;
          recurring_rule_id?: string | null;
          checked_in_at?: string | null;
          checked_in_by_user_id?: string | null;
          check_in_lat?: number | null;
          check_in_lng?: number | null;
          check_in_accuracy_m?: number | null;
          check_in_location_status?:
            Database['public']['Enums']['visit_check_in_location_status'] | null;
          completed_at?: string | null;
          completed_by_user_id?: string | null;
          route_sequence?: number | null;
          completion_payment_collected?: boolean | null;
          completion_collected_method?: Database['public']['Enums']['tenant_payment_method'] | null;
          completion_check_number?: string | null;
          completion_collected_amount_cents?: number | null;
          completion_invoice_id?: string | null;
          coverage_status?: Database['public']['Enums']['visit_coverage_status'] | null;
          coverage_grant_id?: string | null;
          coverage_makeup_id?: string | null;
          coverage_cancel_party?: Database['public']['Enums']['visit_coverage_cancel_party'] | null;
          coverage_addon_invoice_id?: string | null;
          schedule_risk?: string | null;
          completion_applied_extras?: Json | null;
          completion_payment_reference?: string | null;
          external_ref?: string | null;
          imported_at?: string | null;
          visit_reminders_enabled?: boolean;
          imported_cleaner_value?: string | null;
          imported_employee_ids?: string | null;
          imported_cleaner_conflict?: boolean;
          imported_roster_ids?: string[] | null;
          imported_assignee_user_ids?: string[] | null;
          imported_assignment_applied_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_scheduled_visits_recurring_rule_id_fkey';
            columns: ['recurring_rule_id'];
            isOneToOne: false;
            referencedRelation: 'recurring_appointment_rules';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_scheduled_visits_consultation_service_template_id_fkey';
            columns: ['consultation_service_template_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_service_templates';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_scheduled_visits_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_scheduled_visits_property_id_fkey';
            columns: ['property_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_customer_properties';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_scheduled_visits_quote_id_fkey';
            columns: ['quote_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_quotes';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_scheduled_visits_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_scheduled_visit_assignees: {
        Row: {
          visit_id: string;
          user_id: string;
          created_at: string;
        };
        Insert: {
          visit_id: string;
          user_id: string;
          created_at?: string;
        };
        Update: {
          visit_id?: string;
          user_id?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_scheduled_visit_assignees_visit_id_fkey';
            columns: ['visit_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_scheduled_visits';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_scheduled_visit_assignees_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'user_profiles';
            referencedColumns: ['user_id'];
          },
        ];
      };
      tenant_visit_proof_photos: {
        Row: {
          id: string;
          tenant_id: string;
          visit_id: string;
          storage_path: string;
          public_url: string;
          uploaded_by_user_id: string | null;
          checklist_item_id: string | null;
          phase: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          visit_id: string;
          storage_path: string;
          public_url: string;
          uploaded_by_user_id?: string | null;
          checklist_item_id?: string | null;
          phase?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          visit_id?: string;
          storage_path?: string;
          public_url?: string;
          uploaded_by_user_id?: string | null;
          checklist_item_id?: string | null;
          phase?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_visit_proof_photos_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_visit_proof_photos_visit_id_fkey';
            columns: ['visit_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_scheduled_visits';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_stripe_connect_accounts: {
        Row: {
          tenant_id: string;
          stripe_account_id: string;
          charges_enabled: boolean;
          payouts_enabled: boolean;
          details_submitted: boolean;
          requirements_disabled_reason: string | null;
          requirements_currently_due: Json | null;
          last_event_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          tenant_id: string;
          stripe_account_id: string;
          charges_enabled?: boolean;
          payouts_enabled?: boolean;
          details_submitted?: boolean;
          requirements_disabled_reason?: string | null;
          requirements_currently_due?: Json | null;
          last_event_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          tenant_id?: string;
          stripe_account_id?: string;
          charges_enabled?: boolean;
          payouts_enabled?: boolean;
          details_submitted?: boolean;
          requirements_disabled_reason?: string | null;
          requirements_currently_due?: Json | null;
          last_event_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_stripe_connect_accounts_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: true;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_stripe_disputes: {
        Row: {
          id: string;
          tenant_id: string;
          stripe_dispute_id: string;
          stripe_charge_id: string | null;
          amount_cents: number;
          status: string;
          raw: Json | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          stripe_dispute_id: string;
          stripe_charge_id?: string | null;
          amount_cents: number;
          status: string;
          raw?: Json | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          stripe_dispute_id?: string;
          stripe_charge_id?: string | null;
          amount_cents?: number;
          status?: string;
          raw?: Json | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_stripe_disputes_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_stripe_payouts: {
        Row: {
          id: string;
          tenant_id: string;
          stripe_payout_id: string;
          amount_cents: number;
          status: string | null;
          arrival_date: string | null;
          raw: Json | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          stripe_payout_id: string;
          amount_cents: number;
          status?: string | null;
          arrival_date?: string | null;
          raw?: Json | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          stripe_payout_id?: string;
          amount_cents?: number;
          status?: string | null;
          arrival_date?: string | null;
          raw?: Json | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_stripe_payouts_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_stripe_refunds: {
        Row: {
          id: string;
          tenant_id: string;
          stripe_refund_id: string;
          stripe_charge_id: string | null;
          amount_cents: number;
          status: string | null;
          raw: Json | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          stripe_refund_id: string;
          stripe_charge_id?: string | null;
          amount_cents: number;
          status?: string | null;
          raw?: Json | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          stripe_refund_id?: string;
          stripe_charge_id?: string | null;
          amount_cents?: number;
          status?: string | null;
          raw?: Json | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_stripe_refunds_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_email_suppressions: {
        Row: {
          id: string;
          tenant_id: string;
          email_normalized: string;
          reason: 'unsubscribe' | 'bounce' | 'complaint' | 'manual';
          source: 'unsubscribe_link' | 'manual' | 'webhook' | 'import';
          campaign_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          email_normalized: string;
          reason: 'unsubscribe' | 'bounce' | 'complaint' | 'manual';
          source?: 'unsubscribe_link' | 'manual' | 'webhook' | 'import';
          campaign_id?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          email_normalized?: string;
          reason?: 'unsubscribe' | 'bounce' | 'complaint' | 'manual';
          source?: 'unsubscribe_link' | 'manual' | 'webhook' | 'import';
          campaign_id?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_email_suppressions_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_email_campaign_audience_segments: {
        Row: {
          id: string;
          tenant_id: string;
          name: string;
          audience_preset:
            | 'all_marketable'
            | 'email_preferred'
            | 'residential'
            | 'portal_nudge'
            | 'open_balance'
            | 'rebooking';
          rebooking_min_days: number;
          rebooking_max_days: number;
          created_by_user_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          name: string;
          audience_preset:
            | 'all_marketable'
            | 'email_preferred'
            | 'residential'
            | 'portal_nudge'
            | 'open_balance'
            | 'rebooking';
          rebooking_min_days?: number;
          rebooking_max_days?: number;
          created_by_user_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          name?: string;
          audience_preset?:
            | 'all_marketable'
            | 'email_preferred'
            | 'residential'
            | 'portal_nudge'
            | 'open_balance'
            | 'rebooking';
          rebooking_min_days?: number;
          rebooking_max_days?: number;
          created_by_user_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_email_campaign_audience_segments_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_email_campaigns: {
        Row: {
          id: string;
          tenant_id: string;
          name: string;
          subject: string;
          template_key: 'promo' | 'seasonal' | 're_engagement' | 'review_ask' | 'service_reminder';
          body_text: string;
          body_html: string;
          audience_preset:
            | 'all_marketable'
            | 'email_preferred'
            | 'residential'
            | 'portal_nudge'
            | 'open_balance'
            | 'rebooking';
          audience_segment_id: string | null;
          status: 'draft' | 'scheduled' | 'sending' | 'sent' | 'failed' | 'cancelled';
          recipient_count: number;
          sent_count: number;
          delivered_count: number;
          opened_count: number;
          clicked_count: number;
          bounced_count: number;
          unsubscribed_count: number;
          scheduled_at: string | null;
          sent_at: string | null;
          created_by_user_id: string | null;
          error_message: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          name: string;
          subject: string;
          template_key: 'promo' | 'seasonal' | 're_engagement' | 'review_ask' | 'service_reminder';
          body_text?: string;
          body_html?: string;
          audience_preset:
            | 'all_marketable'
            | 'email_preferred'
            | 'residential'
            | 'portal_nudge'
            | 'open_balance'
            | 'rebooking';
          audience_segment_id?: string | null;
          status?: 'draft' | 'scheduled' | 'sending' | 'sent' | 'failed' | 'cancelled';
          recipient_count?: number;
          sent_count?: number;
          delivered_count?: number;
          opened_count?: number;
          clicked_count?: number;
          bounced_count?: number;
          unsubscribed_count?: number;
          scheduled_at?: string | null;
          sent_at?: string | null;
          created_by_user_id?: string | null;
          error_message?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          name?: string;
          subject?: string;
          template_key?: 'promo' | 'seasonal' | 're_engagement' | 'review_ask' | 'service_reminder';
          body_text?: string;
          body_html?: string;
          audience_preset?:
            | 'all_marketable'
            | 'email_preferred'
            | 'residential'
            | 'portal_nudge'
            | 'open_balance'
            | 'rebooking';
          audience_segment_id?: string | null;
          status?: 'draft' | 'scheduled' | 'sending' | 'sent' | 'failed' | 'cancelled';
          recipient_count?: number;
          sent_count?: number;
          delivered_count?: number;
          opened_count?: number;
          clicked_count?: number;
          bounced_count?: number;
          unsubscribed_count?: number;
          scheduled_at?: string | null;
          sent_at?: string | null;
          created_by_user_id?: string | null;
          error_message?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_email_campaigns_audience_segment_id_fkey';
            columns: ['audience_segment_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_email_campaign_audience_segments';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_email_campaigns_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_email_campaign_recipients: {
        Row: {
          id: string;
          tenant_id: string;
          campaign_id: string;
          customer_id: string;
          email: string;
          status: 'pending' | 'sent' | 'delivered' | 'failed' | 'bounced' | 'skipped';
          resend_email_id: string | null;
          sent_at: string | null;
          delivered_at: string | null;
          opened_at: string | null;
          clicked_at: string | null;
          bounced_at: string | null;
          error_message: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          campaign_id: string;
          customer_id: string;
          email: string;
          status?: 'pending' | 'sent' | 'delivered' | 'failed' | 'bounced' | 'skipped';
          resend_email_id?: string | null;
          sent_at?: string | null;
          delivered_at?: string | null;
          opened_at?: string | null;
          clicked_at?: string | null;
          bounced_at?: string | null;
          error_message?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          campaign_id?: string;
          customer_id?: string;
          email?: string;
          status?: 'pending' | 'sent' | 'delivered' | 'failed' | 'bounced' | 'skipped';
          resend_email_id?: string | null;
          sent_at?: string | null;
          delivered_at?: string | null;
          opened_at?: string | null;
          clicked_at?: string | null;
          bounced_at?: string | null;
          error_message?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_email_campaign_recipients_campaign_id_fkey';
            columns: ['campaign_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_email_campaigns';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_email_campaign_recipients_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_email_campaign_recipients_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      compensation_rules: {
        Row: {
          id: string;
          tenant_id: string;
          name: string;
          rule_type: 'commission_percent_bps' | 'tip_split_percent_bps' | 'flat_per_job_cents';
          percent_bps: number | null;
          flat_cents: number | null;
          applies_to_role: string | null;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          name: string;
          rule_type: 'commission_percent_bps' | 'tip_split_percent_bps' | 'flat_per_job_cents';
          percent_bps?: number | null;
          flat_cents?: number | null;
          applies_to_role?: string | null;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          name?: string;
          rule_type?: 'commission_percent_bps' | 'tip_split_percent_bps' | 'flat_per_job_cents';
          percent_bps?: number | null;
          flat_cents?: number | null;
          applies_to_role?: string | null;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'compensation_rules_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      report_runs: {
        Row: {
          id: string;
          tenant_id: string;
          report_slug: string;
          params: Json;
          status: 'pending' | 'ready' | 'failed';
          result_json: Json | null;
          row_count: number | null;
          csv_storage_path: string | null;
          pdf_storage_path: string | null;
          expires_at: string | null;
          created_by_user_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          report_slug: string;
          params?: Json;
          status?: 'pending' | 'ready' | 'failed';
          result_json?: Json | null;
          row_count?: number | null;
          csv_storage_path?: string | null;
          pdf_storage_path?: string | null;
          expires_at?: string | null;
          created_by_user_id?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          report_slug?: string;
          params?: Json;
          status?: 'pending' | 'ready' | 'failed';
          result_json?: Json | null;
          row_count?: number | null;
          csv_storage_path?: string | null;
          pdf_storage_path?: string | null;
          expires_at?: string | null;
          created_by_user_id?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'report_runs_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      resend_webhook_events: {
        Row: {
          id: string;
          resend_event_id: string;
          event_type: string;
          payload: Json;
          processed_at: string;
        };
        Insert: {
          id?: string;
          resend_event_id: string;
          event_type: string;
          payload: Json;
          processed_at?: string;
        };
        Update: {
          id?: string;
          resend_event_id?: string;
          event_type?: string;
          payload?: Json;
          processed_at?: string;
        };
        Relationships: [];
      };
      tenant_invoice_reminder_log: {
        Row: {
          id: string;
          tenant_id: string;
          invoice_id: string;
          channel: string;
          reminder_kind: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          invoice_id: string;
          channel: string;
          reminder_kind?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          invoice_id?: string;
          channel?: string;
          reminder_kind?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_invoice_reminder_log_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_invoice_reminder_log_invoice_id_fkey';
            columns: ['invoice_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_invoices';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_applied_route_days: {
        Row: {
          tenant_id: string;
          service_date: string;
          user_id: string;
          estimate_kind: string;
          miles: number;
          drive_seconds: number | null;
          stop_count: number;
          day_fingerprint: string;
          applied_at: string;
        };
        Insert: {
          tenant_id: string;
          service_date: string;
          user_id: string;
          estimate_kind: string;
          miles: number;
          drive_seconds?: number | null;
          stop_count: number;
          day_fingerprint: string;
          applied_at?: string;
        };
        Update: {
          tenant_id?: string;
          service_date?: string;
          user_id?: string;
          estimate_kind?: string;
          miles?: number;
          drive_seconds?: number | null;
          stop_count?: number;
          day_fingerprint?: string;
          applied_at?: string;
        };
        Relationships: [];
      };
      tenant_cleaner_route_bases: {
        Row: {
          id: string;
          tenant_id: string;
          user_id: string;
          service_date: string | null;
          start_kind: string;
          start_location_id: string | null;
          end_kind: string;
          end_location_id: string | null;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          user_id: string;
          service_date?: string | null;
          start_kind?: string;
          start_location_id?: string | null;
          end_kind?: string;
          end_location_id?: string | null;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          user_id?: string;
          service_date?: string | null;
          start_kind?: string;
          start_location_id?: string | null;
          end_kind?: string;
          end_location_id?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      tenant_route_locations: {
        Row: {
          id: string;
          tenant_id: string;
          label: string;
          address_line1: string;
          city: string | null;
          state: string | null;
          postal_code: string | null;
          latitude: number | null;
          longitude: number | null;
          geocode_status: string | null;
          geocode_reason: string | null;
          geocode_source: string | null;
          geocode_accuracy: string | null;
          geocoded_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          label: string;
          address_line1: string;
          city?: string | null;
          state?: string | null;
          postal_code?: string | null;
          latitude?: number | null;
          longitude?: number | null;
          geocode_status?: string | null;
          geocode_reason?: string | null;
          geocode_source?: string | null;
          geocode_accuracy?: string | null;
          geocoded_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          label?: string;
          address_line1?: string;
          city?: string | null;
          state?: string | null;
          postal_code?: string | null;
          latitude?: number | null;
          longitude?: number | null;
          geocode_status?: string | null;
          geocode_reason?: string | null;
          geocode_source?: string | null;
          geocode_accuracy?: string | null;
          geocoded_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      tenant_mileage_places: {
        Row: {
          id: string;
          tenant_id: string;
          name: string;
          address: string;
          latitude: number | null;
          longitude: number | null;
          kind: Database['public']['Enums']['mileage_place_kind'];
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          name: string;
          address: string;
          latitude?: number | null;
          longitude?: number | null;
          kind?: Database['public']['Enums']['mileage_place_kind'];
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          name?: string;
          address?: string;
          latitude?: number | null;
          longitude?: number | null;
          kind?: Database['public']['Enums']['mileage_place_kind'];
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_mileage_places_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_mileage_days: {
        Row: {
          id: string;
          tenant_id: string;
          user_id: string;
          work_date: string;
          status: Database['public']['Enums']['mileage_day_status'];
          vehicle: Database['public']['Enums']['mileage_vehicle'];
          odometer_start: number | null;
          odometer_end: number | null;
          counted_miles: number;
          reimbursement_cents: number | null;
          note: string | null;
          confirmed_at: string | null;
          approved_at: string | null;
          approved_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          user_id: string;
          work_date: string;
          status?: Database['public']['Enums']['mileage_day_status'];
          vehicle?: Database['public']['Enums']['mileage_vehicle'];
          odometer_start?: number | null;
          odometer_end?: number | null;
          counted_miles?: number;
          reimbursement_cents?: number | null;
          note?: string | null;
          confirmed_at?: string | null;
          approved_at?: string | null;
          approved_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          user_id?: string;
          work_date?: string;
          status?: Database['public']['Enums']['mileage_day_status'];
          vehicle?: Database['public']['Enums']['mileage_vehicle'];
          odometer_start?: number | null;
          odometer_end?: number | null;
          counted_miles?: number;
          reimbursement_cents?: number | null;
          note?: string | null;
          confirmed_at?: string | null;
          approved_at?: string | null;
          approved_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_mileage_days_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_mileage_legs: {
        Row: {
          id: string;
          day_id: string;
          tenant_id: string;
          sequence: number;
          origin_label: string;
          origin_kind: Database['public']['Enums']['mileage_place_kind'];
          origin_lat: number | null;
          origin_lng: number | null;
          dest_label: string;
          dest_kind: Database['public']['Enums']['mileage_place_kind'];
          dest_lat: number | null;
          dest_lng: number | null;
          visit_id: string | null;
          included: boolean;
          miles: number | null;
          source: Database['public']['Enums']['mileage_leg_source'];
          check_in_away: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          day_id: string;
          tenant_id: string;
          sequence: number;
          origin_label: string;
          origin_kind: Database['public']['Enums']['mileage_place_kind'];
          origin_lat?: number | null;
          origin_lng?: number | null;
          dest_label: string;
          dest_kind: Database['public']['Enums']['mileage_place_kind'];
          dest_lat?: number | null;
          dest_lng?: number | null;
          visit_id?: string | null;
          included?: boolean;
          miles?: number | null;
          source?: Database['public']['Enums']['mileage_leg_source'];
          check_in_away?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          day_id?: string;
          tenant_id?: string;
          sequence?: number;
          origin_label?: string;
          origin_kind?: Database['public']['Enums']['mileage_place_kind'];
          origin_lat?: number | null;
          origin_lng?: number | null;
          dest_label?: string;
          dest_kind?: Database['public']['Enums']['mileage_place_kind'];
          dest_lat?: number | null;
          dest_lng?: number | null;
          visit_id?: string | null;
          included?: boolean;
          miles?: number | null;
          source?: Database['public']['Enums']['mileage_leg_source'];
          check_in_away?: boolean;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_mileage_legs_day_id_fkey';
            columns: ['day_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_mileage_days';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_mileage_segments: {
        Row: {
          id: string;
          tenant_id: string;
          origin_key: string;
          dest_key: string;
          miles: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          origin_key: string;
          dest_key: string;
          miles: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          origin_key?: string;
          dest_key?: string;
          miles?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_mileage_segments_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_locations: {
        Row: {
          id: string;
          tenant_id: string;
          name: string;
          code: string | null;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          name: string;
          code?: string | null;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          name?: string;
          code?: string | null;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_locations_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_service_zones: {
        Row: {
          id: string;
          tenant_id: string;
          name: string;
          is_active: boolean;
          sort_order: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          name: string;
          is_active?: boolean;
          sort_order?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          name?: string;
          is_active?: boolean;
          sort_order?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_service_zones_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_api_keys: {
        Row: {
          id: string;
          tenant_id: string;
          name: string;
          key_prefix: string;
          key_hash: string;
          created_by_user_id: string | null;
          last_used_at: string | null;
          revoked_at: string | null;
          created_at: string;
          allow_writes: boolean;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          name: string;
          key_prefix: string;
          key_hash: string;
          created_by_user_id?: string | null;
          last_used_at?: string | null;
          revoked_at?: string | null;
          created_at?: string;
          allow_writes?: boolean;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          name?: string;
          key_prefix?: string;
          key_hash?: string;
          created_by_user_id?: string | null;
          last_used_at?: string | null;
          revoked_at?: string | null;
          created_at?: string;
          allow_writes?: boolean;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_api_keys_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_api_write_requests: {
        Row: {
          id: string;
          tenant_id: string;
          api_key_id: string;
          action: string;
          idempotency_key: string;
          request_fingerprint: string | null;
          target_id: string | null;
          result: Json;
          completed_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          api_key_id: string;
          action: string;
          idempotency_key: string;
          request_fingerprint?: string | null;
          target_id?: string | null;
          result?: Json;
          completed_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          api_key_id?: string;
          action?: string;
          idempotency_key?: string;
          request_fingerprint?: string | null;
          target_id?: string | null;
          result?: Json;
          completed_at?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_api_write_requests_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_api_write_requests_api_key_id_fkey';
            columns: ['api_key_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_api_keys';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_webhook_endpoints: {
        Row: {
          id: string;
          tenant_id: string;
          url: string;
          description: string | null;
          signing_secret: string;
          signing_secret_prefix: string;
          event_types: string[];
          enabled: boolean;
          created_by_user_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          url: string;
          description?: string | null;
          signing_secret: string;
          signing_secret_prefix: string;
          event_types?: string[];
          enabled?: boolean;
          created_by_user_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          url?: string;
          description?: string | null;
          signing_secret?: string;
          signing_secret_prefix?: string;
          event_types?: string[];
          enabled?: boolean;
          created_by_user_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_webhook_endpoints_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_webhook_deliveries: {
        Row: {
          id: string;
          tenant_id: string;
          endpoint_id: string;
          event_type: string;
          event_id: string;
          payload: Json;
          status: string;
          attempt_count: number;
          http_status: number | null;
          response_body_preview: string | null;
          error_message: string | null;
          next_retry_at: string | null;
          delivered_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          endpoint_id: string;
          event_type: string;
          event_id: string;
          payload: Json;
          status?: string;
          attempt_count?: number;
          http_status?: number | null;
          response_body_preview?: string | null;
          error_message?: string | null;
          next_retry_at?: string | null;
          delivered_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          endpoint_id?: string;
          event_type?: string;
          event_id?: string;
          payload?: Json;
          status?: string;
          attempt_count?: number;
          http_status?: number | null;
          response_body_preview?: string | null;
          error_message?: string | null;
          next_retry_at?: string | null;
          delivered_at?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_webhook_deliveries_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_webhook_deliveries_endpoint_id_fkey';
            columns: ['endpoint_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_webhook_endpoints';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_customer_portal_domains: {
        Row: {
          id: string;
          tenant_id: string;
          hostname: string;
          status: string;
          verification_token: string | null;
          verified_at: string | null;
          vercel_verification: Json | null;
          vercel_last_error: string | null;
          auth_redirect_registered_at: string | null;
          auth_redirect_last_error: string | null;
          site_mode: Database['public']['Enums']['tenant_public_domain_site_mode'];
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          hostname: string;
          status?: string;
          verification_token?: string | null;
          verified_at?: string | null;
          vercel_verification?: Json | null;
          vercel_last_error?: string | null;
          auth_redirect_registered_at?: string | null;
          auth_redirect_last_error?: string | null;
          site_mode?: Database['public']['Enums']['tenant_public_domain_site_mode'];
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          hostname?: string;
          status?: string;
          verification_token?: string | null;
          verified_at?: string | null;
          vercel_verification?: Json | null;
          vercel_last_error?: string | null;
          auth_redirect_registered_at?: string | null;
          auth_redirect_last_error?: string | null;
          site_mode?: Database['public']['Enums']['tenant_public_domain_site_mode'];
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_customer_portal_domains_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: true;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_marketing_leads: {
        Row: {
          id: string;
          tenant_id: string;
          page_id: string | null;
          source: Database['public']['Enums']['tenant_marketing_lead_source'];
          name: string;
          email: string;
          phone: string | null;
          message: string | null;
          service_address_line1: string | null;
          service_city: string | null;
          service_state: string | null;
          service_postal_code: string | null;
          status: Database['public']['Enums']['tenant_marketing_lead_status'];
          customer_id: string | null;
          service_interest: string | null;
          preferred_time_window: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          page_id?: string | null;
          source?: Database['public']['Enums']['tenant_marketing_lead_source'];
          name: string;
          email: string;
          phone?: string | null;
          message?: string | null;
          service_address_line1?: string | null;
          service_city?: string | null;
          service_state?: string | null;
          service_postal_code?: string | null;
          status?: Database['public']['Enums']['tenant_marketing_lead_status'];
          customer_id?: string | null;
          service_interest?: string | null;
          preferred_time_window?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          page_id?: string | null;
          source?: Database['public']['Enums']['tenant_marketing_lead_source'];
          name?: string;
          email?: string;
          phone?: string | null;
          message?: string | null;
          service_address_line1?: string | null;
          service_city?: string | null;
          service_state?: string | null;
          service_postal_code?: string | null;
          status?: Database['public']['Enums']['tenant_marketing_lead_status'];
          customer_id?: string | null;
          service_interest?: string | null;
          preferred_time_window?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_marketing_leads_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_marketing_pages: {
        Row: {
          id: string;
          tenant_id: string;
          slug: string;
          page_type: Database['public']['Enums']['tenant_marketing_page_type'];
          status: Database['public']['Enums']['tenant_marketing_page_status'];
          sort_order: number;
          meta_title: string;
          meta_description: string;
          og_image_url: string | null;
          eyebrow: string;
          headline: string;
          lead: string;
          sections: Json;
          faq: Json;
          related_links: Json;
          cta_title: string | null;
          cta_lead: string | null;
          location_name: string | null;
          city: string | null;
          state: string | null;
          postal_code: string | null;
          published_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          slug: string;
          page_type?: Database['public']['Enums']['tenant_marketing_page_type'];
          status?: Database['public']['Enums']['tenant_marketing_page_status'];
          sort_order?: number;
          meta_title?: string;
          meta_description?: string;
          og_image_url?: string | null;
          eyebrow?: string;
          headline?: string;
          lead?: string;
          sections?: Json;
          faq?: Json;
          related_links?: Json;
          cta_title?: string | null;
          cta_lead?: string | null;
          location_name?: string | null;
          city?: string | null;
          state?: string | null;
          postal_code?: string | null;
          published_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          slug?: string;
          page_type?: Database['public']['Enums']['tenant_marketing_page_type'];
          status?: Database['public']['Enums']['tenant_marketing_page_status'];
          sort_order?: number;
          meta_title?: string;
          meta_description?: string;
          og_image_url?: string | null;
          eyebrow?: string;
          headline?: string;
          lead?: string;
          sections?: Json;
          faq?: Json;
          related_links?: Json;
          cta_title?: string | null;
          cta_lead?: string | null;
          location_name?: string | null;
          city?: string | null;
          state?: string | null;
          postal_code?: string | null;
          published_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_marketing_pages_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_marketing_site_settings: {
        Row: {
          tenant_id: string;
          is_published: boolean;
          homepage_slug: string;
          default_cta_label: string;
          default_cta_href: string;
          contact_email: string | null;
          contact_phone: string | null;
          service_area_summary: string | null;
          social_links: Json;
          site_template: Database['public']['Enums']['tenant_marketing_site_template'];
          color_scheme: Database['public']['Enums']['tenant_marketing_site_color_scheme'];
          custom_accent_color: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          tenant_id: string;
          is_published?: boolean;
          homepage_slug?: string;
          default_cta_label?: string;
          default_cta_href?: string;
          contact_email?: string | null;
          contact_phone?: string | null;
          service_area_summary?: string | null;
          social_links?: Json;
          site_template?: Database['public']['Enums']['tenant_marketing_site_template'];
          color_scheme?: Database['public']['Enums']['tenant_marketing_site_color_scheme'];
          custom_accent_color?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          tenant_id?: string;
          is_published?: boolean;
          homepage_slug?: string;
          default_cta_label?: string;
          default_cta_href?: string;
          contact_email?: string | null;
          contact_phone?: string | null;
          service_area_summary?: string | null;
          social_links?: Json;
          site_template?: Database['public']['Enums']['tenant_marketing_site_template'];
          color_scheme?: Database['public']['Enums']['tenant_marketing_site_color_scheme'];
          custom_accent_color?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_marketing_site_settings_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: true;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_sms_conversations: {
        Row: {
          id: string;
          tenant_id: string;
          customer_id: string | null;
          contact_phone_e164: string;
          contact_phone_lookup_hash: string | null;
          tenant_number_e164: string;
          unmatched: boolean;
          customer_link: string | null;
          last_message_at: string;
          last_message_preview: string;
          unread_count: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          customer_id?: string | null;
          contact_phone_e164: string;
          contact_phone_lookup_hash?: string | null;
          tenant_number_e164: string;
          unmatched?: boolean;
          customer_link?: string | null;
          last_message_at?: string;
          last_message_preview?: string;
          unread_count?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          customer_id?: string | null;
          contact_phone_e164?: string;
          contact_phone_lookup_hash?: string | null;
          tenant_number_e164?: string;
          unmatched?: boolean;
          customer_link?: string | null;
          last_message_at?: string;
          last_message_preview?: string;
          unread_count?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_sms_conversations_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_sms_conversations_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_sms_conversation_messages: {
        Row: {
          id: string;
          tenant_id: string;
          conversation_id: string;
          direction: string;
          body: string;
          provider_message_id: string | null;
          channel: string;
          keyword_action: string | null;
          occurred_at: string;
          read_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          conversation_id: string;
          direction: string;
          body?: string;
          provider_message_id?: string | null;
          channel: string;
          keyword_action?: string | null;
          occurred_at: string;
          read_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          conversation_id?: string;
          direction?: string;
          body?: string;
          provider_message_id?: string | null;
          channel?: string;
          keyword_action?: string | null;
          occurred_at?: string;
          read_at?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_sms_conversation_messages_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_sms_conversation_messages_conversation_id_fkey';
            columns: ['conversation_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_sms_conversations';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_visit_alerts: {
        Row: {
          id: string;
          tenant_id: string;
          visit_id: string | null;
          kind: string;
          user_id: string | null;
          title: string;
          body: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          visit_id?: string | null;
          kind: string;
          user_id?: string | null;
          title: string;
          body: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          visit_id?: string | null;
          kind?: string;
          user_id?: string | null;
          title?: string;
          body?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_visit_alerts_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_member_pay_profiles: {
        Row: {
          id: string;
          tenant_id: string;
          user_id: string;
          pay_type: string;
          hourly_rate_cents: number;
          flat_per_job_cents: number;
          commission_bps: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          user_id: string;
          pay_type: string;
          hourly_rate_cents?: number;
          flat_per_job_cents?: number;
          commission_bps?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          user_id?: string;
          pay_type?: string;
          hourly_rate_cents?: number;
          flat_per_job_cents?: number;
          commission_bps?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_member_pay_profiles_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_pay_periods: {
        Row: {
          id: string;
          tenant_id: string;
          period_start: string;
          period_end: string;
          status: string;
          approved_by: string | null;
          approved_at: string | null;
          paid_at: string | null;
          snapshot: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          period_start: string;
          period_end: string;
          status?: string;
          approved_by?: string | null;
          approved_at?: string | null;
          paid_at?: string | null;
          snapshot?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          period_start?: string;
          period_end?: string;
          status?: string;
          approved_by?: string | null;
          approved_at?: string | null;
          paid_at?: string | null;
          snapshot?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_pay_periods_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_visit_tips: {
        Row: {
          id: string;
          tenant_id: string;
          visit_id: string;
          amount_cents: number;
          source: string;
          collected_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          visit_id: string;
          amount_cents: number;
          source?: string;
          collected_by?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          visit_id?: string;
          amount_cents?: number;
          source?: string;
          collected_by?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_visit_tips_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_visit_tips_visit_id_fkey';
            columns: ['visit_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_scheduled_visits';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_visit_rating_tokens: {
        Row: {
          id: string;
          tenant_id: string;
          visit_id: string;
          customer_id: string;
          token_hash: string;
          expires_at: string;
          used_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          visit_id: string;
          customer_id: string;
          token_hash: string;
          expires_at: string;
          used_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          visit_id?: string;
          customer_id?: string;
          token_hash?: string;
          expires_at?: string;
          used_at?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_visit_rating_tokens_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_visit_ratings: {
        Row: {
          id: string;
          tenant_id: string;
          visit_id: string;
          customer_id: string;
          rating: number;
          comment: string | null;
          source: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          visit_id: string;
          customer_id: string;
          rating: number;
          comment?: string | null;
          source: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          visit_id?: string;
          customer_id?: string;
          rating?: number;
          comment?: string | null;
          source?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_visit_ratings_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_visit_quality_events: {
        Row: {
          id: string;
          tenant_id: string;
          visit_id: string;
          customer_id: string;
          cleaner_user_id: string | null;
          kind: string;
          note: string | null;
          occurred_at: string;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          visit_id: string;
          customer_id: string;
          cleaner_user_id?: string | null;
          kind: string;
          note?: string | null;
          occurred_at?: string;
          created_by?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          visit_id?: string;
          customer_id?: string;
          cleaner_user_id?: string | null;
          kind?: string;
          note?: string | null;
          occurred_at?: string;
          created_by?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_visit_quality_events_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_sms_opt_outs: {
        Row: {
          tenant_id: string;
          phone_e164: string;
          phone_lookup_hash: string | null;
          opted_out: boolean;
          event_at: string;
          source: string;
          updated_at: string;
        };
        Insert: {
          tenant_id: string;
          phone_e164: string;
          phone_lookup_hash?: string | null;
          opted_out: boolean;
          event_at: string;
          source: string;
          updated_at?: string;
        };
        Update: {
          tenant_id?: string;
          phone_e164?: string;
          phone_lookup_hash?: string | null;
          opted_out?: boolean;
          event_at?: string;
          source?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_sms_opt_outs_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_sms_messages: {
        Row: {
          id: string;
          tenant_id: string;
          to_phone_e164: string;
          to_phone_lookup_hash: string | null;
          body_preview: string;
          segment_count: number;
          purpose: string;
          status: string;
          provider_message_id: string | null;
          delivery_status: string | null;
          channel: string;
          error_message: string | null;
          related_visit_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          to_phone_e164: string;
          to_phone_lookup_hash?: string | null;
          body_preview: string;
          segment_count?: number;
          purpose: string;
          status?: string;
          provider_message_id?: string | null;
          delivery_status?: string | null;
          channel?: string;
          error_message?: string | null;
          related_visit_id?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          to_phone_e164?: string;
          to_phone_lookup_hash?: string | null;
          body_preview?: string;
          segment_count?: number;
          purpose?: string;
          status?: string;
          provider_message_id?: string | null;
          delivery_status?: string | null;
          channel?: string;
          error_message?: string | null;
          related_visit_id?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_sms_messages_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tenant_sms_messages_related_visit_id_fkey';
            columns: ['related_visit_id'];
            isOneToOne: false;
            referencedRelation: 'tenant_scheduled_visits';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_usage_snapshots: {
        Row: {
          id: string;
          tenant_id: string;
          snapshot_date: string;
          active_user_count: number;
          active_customer_count: number;
          sms_segments_used: number;
          email_sends: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          snapshot_date: string;
          active_user_count?: number;
          active_customer_count?: number;
          sms_segments_used?: number;
          email_sends?: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          snapshot_date?: string;
          active_user_count?: number;
          active_customer_count?: number;
          sms_segments_used?: number;
          email_sends?: number;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_usage_snapshots_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenants: {
        Row: {
          id: string;
          slug: string;
          name: string;
          timezone: string;
          is_active: boolean;
          stripe_connect_status: Database['public']['Enums']['tenant_stripe_connect_status'];
          admin_access_suspended_at: string | null;
          admin_access_suspended_reason: string | null;
          connect_charges_frozen_at: string | null;
          connect_charges_frozen_reason: string | null;
          fraud_high_risk_at: string | null;
          fraud_high_risk_reason: string | null;
          connect_enforcement_status: string;
          connect_enforcement_at: string | null;
          connect_enforcement_error: string | null;
          business_email: string | null;
          business_phone: string | null;
          customer_review_url: string | null;
          brand_color: string | null;
          logo_url: string | null;
          address_line1: string | null;
          city: string | null;
          state: string | null;
          postal_code: string | null;
          latitude: number | null;
          longitude: number | null;
          geocode_reason: string | null;
          geocode_status: string | null;
          geocode_source: string | null;
          geocode_accuracy: string | null;
          geocoded_at: string | null;
          country: string;
          work_week_days: string[];
          work_day_start: string;
          work_day_end: string;
          work_day_hours: Json | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          slug: string;
          name: string;
          timezone?: string;
          is_active?: boolean;
          stripe_connect_status?: Database['public']['Enums']['tenant_stripe_connect_status'];
          admin_access_suspended_at?: string | null;
          admin_access_suspended_reason?: string | null;
          connect_charges_frozen_at?: string | null;
          connect_charges_frozen_reason?: string | null;
          fraud_high_risk_at?: string | null;
          fraud_high_risk_reason?: string | null;
          connect_enforcement_status?: string;
          connect_enforcement_at?: string | null;
          connect_enforcement_error?: string | null;
          business_email?: string | null;
          business_phone?: string | null;
          customer_review_url?: string | null;
          brand_color?: string | null;
          logo_url?: string | null;
          address_line1?: string | null;
          city?: string | null;
          state?: string | null;
          postal_code?: string | null;
          latitude?: number | null;
          longitude?: number | null;
          geocode_reason?: string | null;
          geocode_status?: string | null;
          geocode_source?: string | null;
          geocode_accuracy?: string | null;
          geocoded_at?: string | null;
          country?: string;
          work_week_days?: string[];
          work_day_start?: string;
          work_day_end?: string;
          work_day_hours?: Json | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          slug?: string;
          name?: string;
          timezone?: string;
          is_active?: boolean;
          stripe_connect_status?: Database['public']['Enums']['tenant_stripe_connect_status'];
          admin_access_suspended_at?: string | null;
          admin_access_suspended_reason?: string | null;
          connect_charges_frozen_at?: string | null;
          connect_charges_frozen_reason?: string | null;
          fraud_high_risk_at?: string | null;
          fraud_high_risk_reason?: string | null;
          connect_enforcement_status?: string;
          connect_enforcement_at?: string | null;
          connect_enforcement_error?: string | null;
          business_email?: string | null;
          business_phone?: string | null;
          customer_review_url?: string | null;
          brand_color?: string | null;
          logo_url?: string | null;
          address_line1?: string | null;
          city?: string | null;
          state?: string | null;
          postal_code?: string | null;
          latitude?: number | null;
          longitude?: number | null;
          geocode_reason?: string | null;
          geocode_status?: string | null;
          geocode_source?: string | null;
          geocode_accuracy?: string | null;
          geocoded_at?: string | null;
          country?: string;
          work_week_days?: string[];
          work_day_start?: string;
          work_day_end?: string;
          work_day_hours?: Json | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };

      platform_commission_attributions: {
        Row: {
          id: string;
          tenant_id: string | null;
          lead_id: string | null;
          rep_user_id: string;
          year_one_rate_bps: number;
          residual_rate_bps: number;
          plan: string | null;
          billing_interval: string | null;
          list_monthly_cents: number | null;
          residual_basis_cents: number | null;
          founding_discount: boolean;
          first_paid_at: string | null;
          year_one_ends_at: string | null;
          residual_ends_at: string | null;
          stripe_customer_id: string | null;
          stripe_subscription_id: string | null;
          cancel_at_period_end: boolean;
          paid_through_at: string | null;
          canceled_at: string | null;
          locked_at: string;
          lock_reason: string;
          corrected_at: string | null;
          correction_reason: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id?: string | null;
          lead_id?: string | null;
          rep_user_id: string;
          year_one_rate_bps?: number;
          residual_rate_bps?: number;
          plan?: string | null;
          billing_interval?: string | null;
          list_monthly_cents?: number | null;
          residual_basis_cents?: number | null;
          founding_discount?: boolean;
          first_paid_at?: string | null;
          year_one_ends_at?: string | null;
          residual_ends_at?: string | null;
          stripe_customer_id?: string | null;
          stripe_subscription_id?: string | null;
          cancel_at_period_end?: boolean;
          paid_through_at?: string | null;
          canceled_at?: string | null;
          locked_at?: string;
          lock_reason?: string;
          corrected_at?: string | null;
          correction_reason?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string | null;
          lead_id?: string | null;
          rep_user_id?: string;
          year_one_rate_bps?: number;
          residual_rate_bps?: number;
          plan?: string | null;
          billing_interval?: string | null;
          list_monthly_cents?: number | null;
          residual_basis_cents?: number | null;
          founding_discount?: boolean;
          first_paid_at?: string | null;
          year_one_ends_at?: string | null;
          residual_ends_at?: string | null;
          stripe_customer_id?: string | null;
          stripe_subscription_id?: string | null;
          cancel_at_period_end?: boolean;
          paid_through_at?: string | null;
          canceled_at?: string | null;
          locked_at?: string;
          lock_reason?: string;
          corrected_at?: string | null;
          correction_reason?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      platform_commission_payments: {
        Row: {
          id: string;
          attribution_id: string;
          tenant_id: string | null;
          payment_key: string;
          stripe_invoice_id: string | null;
          stripe_charge_id: string | null;
          stripe_payment_intent_id: string | null;
          amount_paid_cents: number;
          tax_cents: number;
          paid_at: string;
          payable_at: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          attribution_id: string;
          tenant_id?: string | null;
          payment_key: string;
          stripe_invoice_id?: string | null;
          stripe_charge_id?: string | null;
          stripe_payment_intent_id?: string | null;
          amount_paid_cents: number;
          tax_cents?: number;
          paid_at: string;
          payable_at: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          attribution_id?: string;
          tenant_id?: string | null;
          payment_key?: string;
          stripe_invoice_id?: string | null;
          stripe_charge_id?: string | null;
          stripe_payment_intent_id?: string | null;
          amount_paid_cents?: number;
          tax_cents?: number;
          paid_at?: string;
          payable_at?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      platform_commission_statements: {
        Row: {
          id: string;
          rep_user_id: string;
          period_year: number;
          period_month: number;
          status: 'owed' | 'approved' | 'paid';
          total_cents: number;
          approved_at: string | null;
          approved_by_user_id: string | null;
          paid_at: string | null;
          paid_by_user_id: string | null;
          payment_reference: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          rep_user_id: string;
          period_year: number;
          period_month: number;
          status?: 'owed' | 'approved' | 'paid';
          total_cents?: number;
          approved_at?: string | null;
          approved_by_user_id?: string | null;
          paid_at?: string | null;
          paid_by_user_id?: string | null;
          payment_reference?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          rep_user_id?: string;
          period_year?: number;
          period_month?: number;
          status?: 'owed' | 'approved' | 'paid';
          total_cents?: number;
          approved_at?: string | null;
          approved_by_user_id?: string | null;
          paid_at?: string | null;
          paid_by_user_id?: string | null;
          payment_reference?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      platform_commission_ledger: {
        Row: {
          id: string;
          attribution_id: string;
          payment_id: string | null;
          statement_id: string | null;
          rep_user_id: string;
          kind: 'year_one' | 'residual' | 'reversal' | 'restoration' | 'adjustment';
          unique_key: string;
          amount_cents: number;
          rate_bps: number | null;
          basis_cents: number | null;
          company_name: string | null;
          earned_at: string;
          payable_at: string;
          reverses_entry_id: string | null;
          reason: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          attribution_id: string;
          payment_id?: string | null;
          statement_id?: string | null;
          rep_user_id: string;
          kind: 'year_one' | 'residual' | 'reversal' | 'restoration' | 'adjustment';
          unique_key: string;
          amount_cents: number;
          rate_bps?: number | null;
          basis_cents?: number | null;
          company_name?: string | null;
          earned_at: string;
          payable_at: string;
          reverses_entry_id?: string | null;
          reason?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          attribution_id?: string;
          payment_id?: string | null;
          statement_id?: string | null;
          rep_user_id?: string;
          kind?: 'year_one' | 'residual' | 'reversal' | 'restoration' | 'adjustment';
          unique_key?: string;
          amount_cents?: number;
          rate_bps?: number | null;
          basis_cents?: number | null;
          company_name?: string | null;
          earned_at?: string;
          payable_at?: string;
          reverses_entry_id?: string | null;
          reason?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      platform_sales_leads: {
        Row: {
          id: string;
          business_name: string;
          owner_name: string | null;
          email: string | null;
          email_normalized: string | null;
          phone: string | null;
          website: string | null;
          city: string | null;
          county: string | null;
          state: string | null;
          source: string;
          stage: string;
          assigned_to_user_id: string | null;
          outreach_recipient_id: string | null;
          tenant_id: string | null;
          last_contacted_at: string | null;
          demo_at: string | null;
          lost_reason: string | null;
          notes: string | null;
          created_by_user_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          business_name: string;
          owner_name?: string | null;
          email?: string | null;
          email_normalized?: string | null;
          phone?: string | null;
          website?: string | null;
          city?: string | null;
          county?: string | null;
          state?: string | null;
          source?: string;
          stage?: string;
          assigned_to_user_id?: string | null;
          outreach_recipient_id?: string | null;
          tenant_id?: string | null;
          last_contacted_at?: string | null;
          demo_at?: string | null;
          lost_reason?: string | null;
          notes?: string | null;
          created_by_user_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          business_name?: string;
          owner_name?: string | null;
          email?: string | null;
          email_normalized?: string | null;
          phone?: string | null;
          website?: string | null;
          city?: string | null;
          county?: string | null;
          state?: string | null;
          source?: string;
          stage?: string;
          assigned_to_user_id?: string | null;
          outreach_recipient_id?: string | null;
          tenant_id?: string | null;
          last_contacted_at?: string | null;
          demo_at?: string | null;
          lost_reason?: string | null;
          notes?: string | null;
          created_by_user_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      platform_sales_activities: {
        Row: {
          id: string;
          lead_id: string;
          actor_user_id: string | null;
          kind: string;
          title: string;
          body: string | null;
          demo_at: string | null;
          demo_outcome: string | null;
          occurred_at: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          lead_id: string;
          actor_user_id?: string | null;
          kind: string;
          title: string;
          body?: string | null;
          demo_at?: string | null;
          demo_outcome?: string | null;
          occurred_at?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          lead_id?: string;
          actor_user_id?: string | null;
          kind?: string;
          title?: string;
          body?: string | null;
          demo_at?: string | null;
          demo_outcome?: string | null;
          occurred_at?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      platform_sales_tasks: {
        Row: {
          id: string;
          lead_id: string;
          assigned_to_user_id: string | null;
          kind: string;
          title: string;
          due_at: string;
          completed_at: string | null;
          created_from: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          lead_id: string;
          assigned_to_user_id?: string | null;
          kind?: string;
          title: string;
          due_at: string;
          completed_at?: string | null;
          created_from?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          lead_id?: string;
          assigned_to_user_id?: string | null;
          kind?: string;
          title?: string;
          due_at?: string;
          completed_at?: string | null;
          created_from?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      tenant_instant_booking_offers: {
        Row: {
          id: string;
          tenant_id: string;
          service_plan_id: string | null;
          service_template_id: string | null;
          name: string;
          duration_minutes: number;
          pricing_method: Database['public']['Enums']['instant_booking_pricing_method'];
          base_amount_cents: number;
          per_sqft_cents: number;
          per_bedroom_cents: number;
          per_bathroom_cents: number;
          currency: string;
          audience: Database['public']['Enums']['booking_service_audience'];
          zone_ids: string[];
          is_active: boolean;
          sort_order: number;
          imported_service_id: string | null;
          imported_service_source: string | null;
          imported_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          service_plan_id?: string | null;
          service_template_id?: string | null;
          name: string;
          duration_minutes?: number;
          pricing_method?: Database['public']['Enums']['instant_booking_pricing_method'];
          base_amount_cents?: number;
          per_sqft_cents?: number;
          per_bedroom_cents?: number;
          per_bathroom_cents?: number;
          currency?: string;
          audience?: Database['public']['Enums']['booking_service_audience'];
          zone_ids?: string[];
          is_active?: boolean;
          sort_order?: number;
          imported_service_id?: string | null;
          imported_service_source?: string | null;
          imported_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          service_plan_id?: string | null;
          service_template_id?: string | null;
          name?: string;
          duration_minutes?: number;
          pricing_method?: Database['public']['Enums']['instant_booking_pricing_method'];
          base_amount_cents?: number;
          per_sqft_cents?: number;
          per_bedroom_cents?: number;
          per_bathroom_cents?: number;
          currency?: string;
          audience?: Database['public']['Enums']['booking_service_audience'];
          zone_ids?: string[];
          is_active?: boolean;
          sort_order?: number;
          imported_service_id?: string | null;
          imported_service_source?: string | null;
          imported_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      tenant_imported_employees: {
        Row: {
          id: string;
          tenant_id: string;
          full_name: string;
          email_normalized: string;
          phone: string | null;
          phone_lookup_hash: string | null;
          imported_employee_id: string | null;
          source: string;
          invite_token: string | null;
          user_id: string | null;
          membership_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          full_name: string;
          email_normalized: string;
          phone?: string | null;
          phone_lookup_hash?: string | null;
          imported_employee_id?: string | null;
          source: string;
          invite_token?: string | null;
          user_id?: string | null;
          membership_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          full_name?: string;
          email_normalized?: string;
          phone?: string | null;
          phone_lookup_hash?: string | null;
          imported_employee_id?: string | null;
          source?: string;
          invite_token?: string | null;
          user_id?: string | null;
          membership_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_imported_employees_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_instant_booking_zone_coverage: {
        Row: {
          id: string;
          tenant_id: string;
          service_zone_id: string;
          postal_codes: string[];
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          service_zone_id: string;
          postal_codes?: string[];
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          service_zone_id?: string;
          postal_codes?: string[];
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      tenant_instant_bookings: {
        Row: {
          id: string;
          tenant_id: string;
          public_token: string;
          offer_id: string | null;
          customer_id: string | null;
          property_id: string | null;
          visit_id: string | null;
          recurring_rule_id: string | null;
          assignee_user_id: string;
          frequency: Database['public']['Enums']['instant_booking_frequency'];
          starts_at: string;
          ends_at: string;
          duration_minutes: number;
          price_cents: number;
          deposit_cents: number;
          currency: string;
          status: Database['public']['Enums']['instant_booking_status'];
          customer_email: string;
          customer_phone: string | null;
          customer_name: string;
          title: string;
          rrule_definition: string | null;
          stripe_checkout_session_id: string | null;
          stripe_payment_intent_id: string | null;
          hold_expires_at: string | null;
          notified_at: string | null;
          intake: Json | null;
          invoice_id: string | null;
          resolution_code: string | null;
          deposit_refunded: boolean;
          deposit_refund_failed_at: string | null;
          deposit_refund_pending_at: string | null;
          customer_bedrooms: number | null;
          customer_bathrooms: number | null;
          customer_sqft: number | null;
          record_bedrooms: number | null;
          record_bathrooms: number | null;
          record_sqft: number | null;
          record_fetched_at: string | null;
          size_mismatch: boolean;
          size_mismatch_reasons: string[];
          size_mismatch_resolved_at: string | null;
          size_mismatch_resolved_by: string | null;
          arrival_bedrooms: number | null;
          arrival_bathrooms: number | null;
          arrival_sqft: number | null;
          arrival_checked_at: string | null;
          arrival_checked_by: string | null;
          quoted_amount_cents: number | null;
          adjusted_amount_cents: number | null;
          price_terms_text: string | null;
          price_terms_version: number | null;
          price_terms_accepted_at: string | null;
          authorization_state: string;
          authorization_amount_cents: number | null;
          authorization_expires_at: string | null;
          stripe_setup_intent_id: string | null;
          stripe_payment_method_id: string | null;
          stripe_customer_id: string | null;
          extra_payment_intent_id: string | null;
          balance_due_cents: number;
          review_status: string;
          review_claimed_at: string | null;
          review_claimed_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          public_token: string;
          offer_id?: string | null;
          customer_id?: string | null;
          property_id?: string | null;
          visit_id?: string | null;
          recurring_rule_id?: string | null;
          assignee_user_id: string;
          frequency?: Database['public']['Enums']['instant_booking_frequency'];
          starts_at: string;
          ends_at: string;
          duration_minutes: number;
          price_cents: number;
          deposit_cents?: number;
          currency?: string;
          status?: Database['public']['Enums']['instant_booking_status'];
          customer_email: string;
          customer_phone?: string | null;
          customer_name: string;
          title: string;
          rrule_definition?: string | null;
          stripe_checkout_session_id?: string | null;
          stripe_payment_intent_id?: string | null;
          hold_expires_at?: string | null;
          notified_at?: string | null;
          intake?: Json | null;
          invoice_id?: string | null;
          resolution_code?: string | null;
          deposit_refunded?: boolean;
          deposit_refund_failed_at?: string | null;
          deposit_refund_pending_at?: string | null;
          customer_bedrooms?: number | null;
          customer_bathrooms?: number | null;
          customer_sqft?: number | null;
          record_bedrooms?: number | null;
          record_bathrooms?: number | null;
          record_sqft?: number | null;
          record_fetched_at?: string | null;
          size_mismatch?: boolean;
          size_mismatch_reasons?: string[];
          size_mismatch_resolved_at?: string | null;
          size_mismatch_resolved_by?: string | null;
          arrival_bedrooms?: number | null;
          arrival_bathrooms?: number | null;
          arrival_sqft?: number | null;
          arrival_checked_at?: string | null;
          arrival_checked_by?: string | null;
          quoted_amount_cents?: number | null;
          adjusted_amount_cents?: number | null;
          price_terms_text?: string | null;
          price_terms_version?: number | null;
          price_terms_accepted_at?: string | null;
          authorization_state?: string;
          authorization_amount_cents?: number | null;
          authorization_expires_at?: string | null;
          stripe_setup_intent_id?: string | null;
          stripe_payment_method_id?: string | null;
          stripe_customer_id?: string | null;
          extra_payment_intent_id?: string | null;
          balance_due_cents?: number;
          review_status?: string;
          review_claimed_at?: string | null;
          review_claimed_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          public_token?: string;
          offer_id?: string | null;
          customer_id?: string | null;
          property_id?: string | null;
          visit_id?: string | null;
          recurring_rule_id?: string | null;
          assignee_user_id?: string;
          frequency?: Database['public']['Enums']['instant_booking_frequency'];
          starts_at?: string;
          ends_at?: string;
          duration_minutes?: number;
          price_cents?: number;
          deposit_cents?: number;
          currency?: string;
          status?: Database['public']['Enums']['instant_booking_status'];
          customer_email?: string;
          customer_phone?: string | null;
          customer_name?: string;
          title?: string;
          rrule_definition?: string | null;
          stripe_checkout_session_id?: string | null;
          stripe_payment_intent_id?: string | null;
          hold_expires_at?: string | null;
          notified_at?: string | null;
          intake?: Json | null;
          invoice_id?: string | null;
          resolution_code?: string | null;
          deposit_refunded?: boolean;
          deposit_refund_failed_at?: string | null;
          deposit_refund_pending_at?: string | null;
          customer_bedrooms?: number | null;
          customer_bathrooms?: number | null;
          customer_sqft?: number | null;
          record_bedrooms?: number | null;
          record_bathrooms?: number | null;
          record_sqft?: number | null;
          record_fetched_at?: string | null;
          size_mismatch?: boolean;
          size_mismatch_reasons?: string[];
          size_mismatch_resolved_at?: string | null;
          size_mismatch_resolved_by?: string | null;
          arrival_bedrooms?: number | null;
          arrival_bathrooms?: number | null;
          arrival_sqft?: number | null;
          arrival_checked_at?: string | null;
          arrival_checked_by?: string | null;
          quoted_amount_cents?: number | null;
          adjusted_amount_cents?: number | null;
          price_terms_text?: string | null;
          price_terms_version?: number | null;
          price_terms_accepted_at?: string | null;
          authorization_state?: string;
          authorization_amount_cents?: number | null;
          authorization_expires_at?: string | null;
          stripe_setup_intent_id?: string | null;
          stripe_payment_method_id?: string | null;
          stripe_customer_id?: string | null;
          extra_payment_intent_id?: string | null;
          balance_due_cents?: number;
          review_status?: string;
          review_claimed_at?: string | null;
          review_claimed_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      tenant_property_record_cache: {
        Row: {
          id: string;
          tenant_id: string;
          address_key: string;
          display_address: string;
          bedrooms: number | null;
          bathrooms: number | null;
          sqft: number | null;
          fetched_at: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          address_key: string;
          display_address: string;
          bedrooms?: number | null;
          bathrooms?: number | null;
          sqft?: number | null;
          fetched_at?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          address_key?: string;
          display_address?: string;
          bedrooms?: number | null;
          bathrooms?: number | null;
          sqft?: number | null;
          fetched_at?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      tenant_property_record_lookup_usage: {
        Row: {
          tenant_id: string;
          period_start: string;
          remote_calls: number;
        };
        Insert: {
          tenant_id: string;
          period_start: string;
          remote_calls?: number;
        };
        Update: {
          tenant_id?: string;
          period_start?: string;
          remote_calls?: number;
        };
        Relationships: [];
      };
      tenant_instant_booking_photos: {
        Row: {
          id: string;
          tenant_id: string;
          booking_id: string;
          storage_path: string;
          public_url: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          booking_id: string;
          storage_path: string;
          public_url: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          booking_id?: string;
          storage_path?: string;
          public_url?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      tenant_booking_slot_locks: {
        Row: {
          id: string;
          tenant_id: string;
          assignee_user_id: string;
          booking_id: string;
          starts_at: string;
          ends_at: string;
          visit_ends_at: string | null;
          expires_at: string | null;
          place_lat: number | null;
          place_lng: number | null;
          place_city: string | null;
          place_state: string | null;
          place_postal: string | null;
          travel_mph: number;
          buffer_minutes: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          assignee_user_id: string;
          booking_id: string;
          starts_at: string;
          ends_at: string;
          visit_ends_at?: string | null;
          expires_at?: string | null;
          place_lat?: number | null;
          place_lng?: number | null;
          place_city?: string | null;
          place_state?: string | null;
          place_postal?: string | null;
          travel_mph?: number;
          buffer_minutes?: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          assignee_user_id?: string;
          booking_id?: string;
          starts_at?: string;
          ends_at?: string;
          visit_ends_at?: string | null;
          expires_at?: string | null;
          place_lat?: number | null;
          place_lng?: number | null;
          place_city?: string | null;
          place_state?: string | null;
          place_postal?: string | null;
          travel_mph?: number;
          buffer_minutes?: number;
          created_at?: string;
        };
        Relationships: [];
      };
      tenant_instant_slot_tokens: {
        Row: {
          token: string;
          tenant_id: string;
          offer_id: string;
          assignee_user_id: string;
          starts_at: string;
          ends_at: string;
          expires_at: string;
          created_at: string;
        };
        Insert: {
          token: string;
          tenant_id: string;
          offer_id: string;
          assignee_user_id: string;
          starts_at: string;
          ends_at: string;
          expires_at: string;
          created_at?: string;
        };
        Update: {
          token?: string;
          tenant_id?: string;
          offer_id?: string;
          assignee_user_id?: string;
          starts_at?: string;
          ends_at?: string;
          expires_at?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      public_rate_limit_buckets: {
        Row: {
          scope: string;
          client_key: string;
          window_started_at: string;
          hit_count: number;
        };
        Insert: {
          scope: string;
          client_key: string;
          window_started_at: string;
          hit_count?: number;
        };
        Update: {
          scope?: string;
          client_key?: string;
          window_started_at?: string;
          hit_count?: number;
        };
        Relationships: [];
      };
      user_authenticator_sessions: {
        Row: {
          session_id: string;
          user_id: string;
          created_at: string;
        };
        Insert: {
          session_id: string;
          user_id: string;
          created_at?: string;
        };
        Update: {
          session_id?: string;
          user_id?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      user_passkeys: {
        Row: {
          id: string;
          user_id: string;
          credential_id: string;
          public_key: string;
          counter: number;
          transports: string[];
          friendly_name: string;
          created_at: string;
          last_used_at: string | null;
        };
        Insert: {
          id?: string;
          user_id: string;
          credential_id: string;
          public_key: string;
          counter?: number;
          transports?: string[];
          friendly_name?: string;
          created_at?: string;
          last_used_at?: string | null;
        };
        Update: {
          id?: string;
          user_id?: string;
          credential_id?: string;
          public_key?: string;
          counter?: number;
          transports?: string[];
          friendly_name?: string;
          created_at?: string;
          last_used_at?: string | null;
        };
        Relationships: [];
      };
      user_passkey_challenges: {
        Row: {
          id: string;
          user_id: string | null;
          challenge: string;
          kind: 'registration' | 'authentication';
          expires_at: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id?: string | null;
          challenge: string;
          kind: 'registration' | 'authentication';
          expires_at: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string | null;
          challenge?: string;
          kind?: 'registration' | 'authentication';
          expires_at?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      user_passkey_sessions: {
        Row: {
          session_id: string;
          user_id: string;
          created_at: string;
        };
        Insert: {
          session_id: string;
          user_id: string;
          created_at?: string;
        };
        Update: {
          session_id?: string;
          user_id?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      user_profiles: {
        Row: {
          user_id: string;
          app_role: 'super_admin' | 'admin' | 'sales' | 'employee' | 'customer';
          display_name: string | null;
          first_name: string | null;
          last_name: string | null;
          avatar_url: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          app_role?: 'super_admin' | 'admin' | 'sales' | 'employee' | 'customer';
          display_name?: string | null;
          first_name?: string | null;
          last_name?: string | null;
          avatar_url?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          user_id?: string;
          app_role?: 'super_admin' | 'admin' | 'sales' | 'employee' | 'customer';
          display_name?: string | null;
          first_name?: string | null;
          last_name?: string | null;
          avatar_url?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      tenant_quickbooks_connections: {
        Row: {
          id: string;
          tenant_id: string;
          realm_id: string;
          environment: 'sandbox' | 'production';
          access_token_ciphertext: string | null;
          refresh_token_ciphertext: string | null;
          access_token_expires_at: string | null;
          refresh_token_expires_at: string | null;
          income_item_id: string | null;
          income_item_name: string | null;
          company_name: string | null;
          service_items: Json;
          tax_codes: Json;
          taxable_tax_code_id: string | null;
          taxable_tax_code_name: string | null;
          nontaxable_tax_code_id: string | null;
          nontaxable_tax_code_name: string | null;
          connected_by_user_id: string | null;
          disconnected_at: string | null;
          refresh_failed_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          realm_id: string;
          environment: 'sandbox' | 'production';
          access_token_ciphertext?: string | null;
          refresh_token_ciphertext?: string | null;
          access_token_expires_at?: string | null;
          refresh_token_expires_at?: string | null;
          income_item_id?: string | null;
          income_item_name?: string | null;
          company_name?: string | null;
          service_items?: Json;
          tax_codes?: Json;
          taxable_tax_code_id?: string | null;
          taxable_tax_code_name?: string | null;
          nontaxable_tax_code_id?: string | null;
          nontaxable_tax_code_name?: string | null;
          connected_by_user_id?: string | null;
          disconnected_at?: string | null;
          refresh_failed_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          realm_id?: string;
          environment?: 'sandbox' | 'production';
          access_token_ciphertext?: string | null;
          refresh_token_ciphertext?: string | null;
          access_token_expires_at?: string | null;
          refresh_token_expires_at?: string | null;
          income_item_id?: string | null;
          income_item_name?: string | null;
          company_name?: string | null;
          service_items?: Json;
          tax_codes?: Json;
          taxable_tax_code_id?: string | null;
          taxable_tax_code_name?: string | null;
          nontaxable_tax_code_id?: string | null;
          nontaxable_tax_code_name?: string | null;
          connected_by_user_id?: string | null;
          disconnected_at?: string | null;
          refresh_failed_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_quickbooks_connections_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: true;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_quickbooks_oauth_states: {
        Row: {
          id: string;
          tenant_id: string;
          user_id: string;
          state_hash: string;
          return_slug: string;
          expires_at: string;
          consumed_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          user_id: string;
          state_hash: string;
          return_slug: string;
          expires_at: string;
          consumed_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          user_id?: string;
          state_hash?: string;
          return_slug?: string;
          expires_at?: string;
          consumed_at?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_quickbooks_oauth_states_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_quickbooks_record_links: {
        Row: {
          id: string;
          tenant_id: string;
          local_type: 'customer' | 'invoice' | 'payment';
          local_id: string;
          qbo_type: 'Customer' | 'Invoice' | 'Payment' | 'RefundReceipt';
          qbo_id: string | null;
          sync_token: string | null;
          external_key: string;
          status: 'pending' | 'synced' | 'failed' | 'mismatch';
          local_total_cents: number | null;
          qbo_total_cents: number | null;
          last_error: string | null;
          attempt_count: number;
          next_attempt_at: string;
          sync_claimed_at: string | null;
          dirty_at: string | null;
          last_synced_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          local_type: 'customer' | 'invoice' | 'payment';
          local_id: string;
          qbo_type: 'Customer' | 'Invoice' | 'Payment' | 'RefundReceipt';
          qbo_id?: string | null;
          sync_token?: string | null;
          external_key: string;
          status?: 'pending' | 'synced' | 'failed' | 'mismatch';
          local_total_cents?: number | null;
          qbo_total_cents?: number | null;
          last_error?: string | null;
          attempt_count?: number;
          next_attempt_at?: string;
          sync_claimed_at?: string | null;
          dirty_at?: string | null;
          last_synced_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          local_type?: 'customer' | 'invoice' | 'payment';
          local_id?: string;
          qbo_type?: 'Customer' | 'Invoice' | 'Payment' | 'RefundReceipt';
          qbo_id?: string | null;
          sync_token?: string | null;
          external_key?: string;
          status?: 'pending' | 'synced' | 'failed' | 'mismatch';
          local_total_cents?: number | null;
          qbo_total_cents?: number | null;
          last_error?: string | null;
          attempt_count?: number;
          next_attempt_at?: string;
          sync_claimed_at?: string | null;
          dirty_at?: string | null;
          last_synced_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_quickbooks_record_links_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
      tenant_quickbooks_sync_log: {
        Row: {
          id: string;
          tenant_id: string;
          link_id: string | null;
          local_type: 'customer' | 'invoice' | 'payment';
          local_id: string;
          action: string;
          outcome: 'success' | 'failed' | 'mismatch' | 'waiting' | 'skipped';
          error_message: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          link_id?: string | null;
          local_type: 'customer' | 'invoice' | 'payment';
          local_id: string;
          action: string;
          outcome: 'success' | 'failed' | 'mismatch' | 'waiting' | 'skipped';
          error_message?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          link_id?: string | null;
          local_type?: 'customer' | 'invoice' | 'payment';
          local_id?: string;
          action?: string;
          outcome?: 'success' | 'failed' | 'mismatch' | 'waiting' | 'skipped';
          error_message?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tenant_quickbooks_sync_log_tenant_id_fkey';
            columns: ['tenant_id'];
            isOneToOne: false;
            referencedRelation: 'tenants';
            referencedColumns: ['id'];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      grant_tenant_support_access: {
        Args: { p_tenant: string; p_actor: string; p_minutes: number };
        Returns: string;
      };
      revoke_tenant_support_access: {
        Args: { p_tenant: string; p_actor: string };
        Returns: Json;
      };
      enqueue_quickbooks_backfill: {
        Args: { p_tenant: string };
        Returns: number;
      };
      apply_cleaner_dispatch: {
        Args: {
          p_tenant_id: string;
          p_snapshot: Json;
          p_plan: Json;
        };
        Returns: undefined;
      };
      consume_text_pack_segments: {
        Args: {
          p_tenant: string;
          p_segments: number;
        };
        Returns: boolean;
      };
      refund_text_pack_segments: {
        Args: {
          p_tenant: string;
          p_segments: number;
        };
        Returns: undefined;
      };
      reserve_sms_segments: {
        Args: {
          p_tenant: string;
          p_segments: number;
          p_meter: string;
          p_allowance: number;
          p_separate_applicant: boolean;
        };
        Returns: Json;
      };
      release_sms_reservation: {
        Args: {
          p_reservation: string;
          p_refund_pack: boolean;
        };
        Returns: undefined;
      };
      hold_instant_booking: {
        Args: {
          p_booking_id: string;
          p_tenant_id: string;
          p_public_token: string;
          p_offer_id: string;
          p_customer_id: string | null;
          p_property_id: string | null;
          p_assignee_user_id: string;
          p_frequency: Database['public']['Enums']['instant_booking_frequency'];
          p_starts_at: string;
          p_ends_at: string;
          p_duration_minutes: number;
          p_price_cents: number;
          p_deposit_cents: number;
          p_currency: string;
          p_customer_email: string;
          p_customer_phone: string;
          p_customer_name: string;
          p_title: string;
          p_rrule_definition: string;
          p_buffer_minutes: number;
          p_hold_minutes: number;
          p_place_lat: number | null;
          p_place_lng: number | null;
          p_place_city: string;
          p_place_state: string;
          p_place_postal: string;
          p_travel_mph: number;
          p_intake: Json;
        };
        Returns: Json;
      };
      reserve_property_record_lookup: {
        Args: {
          p_tenant_id: string;
          p_period_start: string;
          p_limit: number;
        };
        Returns: number;
      };
      consume_public_rate_limit: {
        Args: {
          p_scope: string;
          p_client_key: string;
          p_limit: number;
          p_window_seconds: number;
        };
        Returns: number;
      };
      finalize_instant_booking: {
        Args: {
          p_booking_id: string;
          p_tenant_id: string;
        };
        Returns: Json;
      };
      claim_sent_webhook: {
        Args: {
          p_webhook_id: string;
        };
        Returns: boolean;
      };
      claim_instant_booking_review: {
        Args: {
          p_booking_id: string;
          p_tenant_id: string;
          p_actor: string;
        };
        Returns: Json;
      };
      lock_platform_commission_attribution: {
        Args: { p_tenant_id: string; p_lead_id: string | null; p_reason: string };
        Returns: string;
      };
      split_recurring_series: {
        Args: {
          p_tenant_id: string;
          p_old_rule_id: string;
          p_split: Json;
        };
        Returns: Json;
      };
      import_tenant_services: {
        Args: {
          p_tenant_id: string;
          p_source: string;
          p_allow_custom: boolean;
          p_rows: Json;
        };
        Returns: Json;
      };

      ensure_founding_card_controls: {
        Args: { p_tenant: string };
        Returns: Json;
      };
      set_founding_card_verification: {
        Args: { p_tenant: string; p_actor: string; p_items: string; p_note: string };
        Returns: Json;
      };
      set_founding_card_switch: {
        Args: { p_tenant: string; p_actor: string; p_enabled: boolean };
        Returns: Json;
      };
      reserve_founding_card_payment: {
        Args: {
          p_tenant: string;
          p_attempt_key: string;
          p_amount_cents: number;
          p_invoice: string | null;
          p_ip_hash: string | null;
          p_office_started: boolean;
          p_kind: string;
          p_reuse_key: string | null;
        };
        Returns: Json;
      };
      release_founding_card_reservation: {
        Args: { p_tenant: string; p_attempt_key: string };
        Returns: Json;
      };
      complete_founding_card_reservation: {
        Args: { p_tenant: string; p_attempt_key: string; p_stripe_id: string | null };
        Returns: Json;
      };
      record_founding_card_failure: {
        Args: {
          p_tenant: string;
          p_attempt_key: string;
          p_invoice: string | null;
          p_ip_hash: string | null;
          p_office_started: boolean;
        };
        Returns: Json;
      };
      pause_founding_card_payments: {
        Args: { p_tenant: string; p_reason: string; p_fraud: boolean };
        Returns: Json;
      };
      restore_founding_card_payments: {
        Args: { p_tenant: string; p_actor: string };
        Returns: Json;
      };
      founding_card_claim_alerts: {
        Args: { p_limit: number };
        Returns: {
          id: string;
          tenant_id: string;
          kind: string;
          detail: string;
          created_at: string;
          sent_at: string | null;
          last_error: string | null;
        }[];
      };
      mark_founding_offer: {
        Args: { p_tenant: string; p_actor: string };
        Returns: Json;
      };
      unmark_founding_offer: {
        Args: { p_tenant: string };
        Returns: Json;
      };
      claim_founding_checkout: {
        Args: { p_tenant: string; p_token: string; p_choice: string; p_plan: string };
        Returns: Json;
      };
      claim_founding_yes: {
        Args: { p_tenant: string; p_token: string };
        Returns: Json;
      };
      release_founding_checkout: {
        Args: { p_tenant: string; p_token: string };
        Returns: Json;
      };
      release_founding_yes: {
        Args: { p_tenant: string; p_token: string };
        Returns: Json;
      };
      import_tenant_quotes_invoices: {
        Args: {
          p_tenant_id: string;
          p_kind: string;
          p_source: string;
          p_actor: string;
          p_rows: Json;
        };
        Returns: Json;
      };
      expire_sent_quotes_past_valid_until: {
        Args: Record<PropertyKey, never>;
        Returns: number;
      };
      claim_quote_channel_send: {
        Args: {
          p_tenant_id: string;
          p_idempotency_key: string;
          p_channel: string;
          p_owner_token: string;
          p_provider_key: string;
          p_lease_expires_at: string;
        };
        Returns: Json;
      };
      tenant_quote_create_with_line_items: {
        Args: {
          p_tenant_id: string;
          p_customer_id: string;
          p_property_id: string | null;
          p_title: string;
          p_status: 'draft' | 'sent' | 'accepted' | 'declined' | 'expired';
          p_amount_cents: number | null;
          p_notes: string | null;
          p_valid_until: string | null;
          p_tax_mode: Database['public']['Enums']['quote_tax_mode'];
          p_tax_rate_bps: number;
          p_quote_discount_kind: Database['public']['Enums']['quote_discount_kind'];
          p_quote_discount_value: number;
          p_line_items: Json;
          p_job_type?: Database['public']['Enums']['customer_property_kind'] | null;
          p_scope_snapshot?: Json;
          p_property_snapshot?: Json;
          p_internal_notes?: string | null;
        };
        Returns: string;
      };
      tenant_quote_save_with_line_items: {
        Args: {
          p_quote_id: string;
          p_tenant_id: string;
          p_title: string;
          p_status: 'draft' | 'sent' | 'accepted' | 'declined' | 'expired';
          p_customer_id: string;
          p_property_id: string | null;
          p_amount_cents: number | null;
          p_notes: string | null;
          p_valid_until: string | null;
          p_tax_mode: Database['public']['Enums']['quote_tax_mode'];
          p_tax_rate_bps: number;
          p_quote_discount_kind: Database['public']['Enums']['quote_discount_kind'];
          p_quote_discount_value: number;
          p_line_items: Json;
          p_job_type?: Database['public']['Enums']['customer_property_kind'] | null;
          p_scope_snapshot?: Json;
          p_property_snapshot?: Json;
          p_internal_notes?: string | null;
        };
        Returns: undefined;
      };
    };
    Enums: {
      bank_link_status: 'active' | 'login_required' | 'disconnected';
      app_role: 'super_admin' | 'admin' | 'sales' | 'employee' | 'customer';
      tenant_role: 'owner' | 'admin' | 'employee' | 'viewer';
      tenant_billing_status: 'trialing' | 'active' | 'past_due' | 'canceled';
      platform_plan_tier: 'starter' | 'pro' | 'business';
      platform_billing_interval: 'month' | 'year';
      quote_status: 'draft' | 'sent' | 'accepted' | 'declined' | 'expired';
      quote_line_frequency: 'one_time' | 'weekly' | 'biweekly' | 'monthly' | 'custom';
      quote_tax_mode: 'none' | 'exclusive';
      quote_discount_kind: 'none' | 'percent' | 'fixed_cents';
      quote_line_discount_kind: 'none' | 'percent' | 'fixed_cents';
      quote_line_pricing_method: 'flat' | 'hourly' | 'per_sqft';
      public_booking_mode: 'off' | 'request' | 'instant' | 'hybrid';
      instant_booking_pricing_method: 'flat' | 'per_sqft' | 'beds_baths';
      instant_booking_frequency: 'one_time' | 'weekly' | 'biweekly' | 'monthly';
      instant_booking_status:
        'hold' | 'confirmed' | 'expired' | 'cancelled' | 'refunded' | 'needs_review';
      booking_service_audience: 'residential' | 'commercial' | 'both';
      tenant_service_template_kind: 'service_line' | 'scope_template' | 'addon';
      service_template_schedule_role: 'initial' | 'recurring' | 'standard';
      customer_property_kind: 'residential' | 'commercial' | 'short_term_rental' | 'other';
      visit_status: 'scheduled' | 'completed' | 'cancelled';
      visit_check_in_location_status: 'captured' | 'denied' | 'unavailable' | 'unsupported';
      visit_reminder_channel: 'email' | 'sms';
      visit_customer_email_kind: 'on_my_way' | 'review_request' | 'visit_summary';
      visit_staffing_status: 'assigned' | 'needs_staffing' | 'override_confirmed';
      tenant_time_off_status: 'pending' | 'approved' | 'denied' | 'cancelled';
      tenant_invoice_status: 'draft' | 'open' | 'paid' | 'void';
      tenant_invoice_source: 'manual' | 'checkout' | 'stripe_billing';
      tenant_payment_method: 'cash' | 'check' | 'zelle' | 'card' | 'ach' | 'other';
      marketing_inquiry_status: 'new' | 'contacted' | 'closed';
      platform_support_message_side: 'tenant' | 'platform';
      platform_support_ticket_category: 'billing' | 'technical' | 'account' | 'other';
      platform_support_ticket_status:
        'open' | 'waiting_on_tenant' | 'waiting_on_platform' | 'resolved' | 'closed';
      quote_acceptance_signature_kind: 'typed_name' | 'drawn_png';
      accepted_quote_schedule_mode: 'prompt_staff' | 'auto_schedule';
      tenant_service_segment: 'residential' | 'commercial' | 'both';
      scheduled_visit_purpose: 'service' | 'consultation';
      tenant_invoice_expectation: 'prepay' | 'pay_after_service';
      tenant_invoice_payment_recorded_via:
        'manual' | 'stripe_checkout' | 'stripe_saved_card' | 'stripe_saved_ach';
      tenant_marketing_lead_source: 'contact_form' | 'quote_request';
      tenant_marketing_lead_status: 'new' | 'contacted' | 'converted' | 'closed';
      tenant_marketing_page_status: 'draft' | 'published';
      tenant_marketing_page_type:
        'home' | 'services' | 'about' | 'contact' | 'faq' | 'service_area' | 'custom';
      tenant_marketing_site_color_scheme:
        'brand' | 'ocean' | 'forest' | 'slate' | 'sunset' | 'plum' | 'custom';
      tenant_marketing_site_template: 'classic' | 'modern' | 'editorial';
      tenant_public_domain_site_mode: 'portal_only' | 'unified';
      tenant_stripe_connect_status: 'not_started' | 'pending' | 'complete' | 'restricted';
      tenant_customer_wallet_transaction_kind:
        'credit_grant' | 'credit_apply' | 'credit_reverse' | 'manual_adjustment';
      tenant_promotion_redemption_status: 'pending' | 'completed' | 'voided';
      tenant_promotion_type: 'percent' | 'fixed_cents' | 'account_credit';
      tenant_promotion_usage_type: 'single_use' | 'single_use_per_customer' | 'ongoing' | 'limited';
      tenant_referral_reward_side_mode: 'referrer_only' | 'double_sided' | 'referee_only';
      referral_attribution_status: 'pending' | 'qualified' | 'voided';
      referral_attribution_source: 'link' | 'manual';
      referral_reward_recipient: 'referrer' | 'referee';
      service_plan_billing_interval: 'week' | 'month' | 'year';
      service_plan_cadence: 'weekly' | 'biweekly' | 'monthly';
      subscription_coverage_grant_status: 'open' | 'disputed' | 'reversed';
      visit_coverage_status: 'covered' | 'waiting' | 'makeup';
      visit_coverage_cancel_party: 'company' | 'customer';
      mileage_day_status: 'draft' | 'confirmed' | 'approved';
      mileage_vehicle: 'personal' | 'company';
      mileage_place_kind: 'home' | 'visit' | 'event' | 'supply' | 'estimate' | 'office' | 'other';
      mileage_leg_source: 'saved' | 'suggested' | 'typed';
      visit_reschedule_request_status: 'pending' | 'completed' | 'declined' | 'withdrawn';
      tenant_customer_subscription_status:
        | 'incomplete'
        | 'incomplete_expired'
        | 'trialing'
        | 'active'
        | 'past_due'
        | 'canceled'
        | 'unpaid'
        | 'paused';
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

export type Tables<T extends keyof Database['public']['Tables']> =
  Database['public']['Tables'][T]['Row'];
export type Enums<T extends keyof Database['public']['Enums']> = Database['public']['Enums'][T];

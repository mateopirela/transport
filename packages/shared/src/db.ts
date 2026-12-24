export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export interface Database {
  public: {
    Tables: {
      audit_log: {
        Row: {
          action: string;
          actor_id: string | null;
          company_id: string | null;
          id: string;
          new_data: Json | null;
          occurred_at: string;
          old_data: Json | null;
          record_id: string | null;
          table_name: string;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          actor_id?: string | null;
          company_id?: string | null;
          id?: string;
          new_data?: Json | null;
          occurred_at?: string;
          old_data?: Json | null;
          record_id?: string | null;
          table_name: string;
        };
        Update: {
          action?: string;
          actor_id?: string | null;
          company_id?: string | null;
          id?: string;
          new_data?: Json | null;
          occurred_at?: string;
          old_data?: Json | null;
          record_id?: string | null;
          table_name?: string;
        };
        Relationships: [];
      };
      auth_attempt_lockouts: {
        Row: {
          failed_count: number;
          kind: string;
          locked_until: string | null;
          updated_at: string;
          user_id: string;
          window_started_at: string | null;
        };
        ComputedFields: never;
        Insert: {
          failed_count?: number;
          kind: string;
          locked_until?: string | null;
          updated_at?: string;
          user_id: string;
          window_started_at?: string | null;
        };
        Update: {
          failed_count?: number;
          kind?: string;
          locked_until?: string | null;
          updated_at?: string;
          user_id?: string;
          window_started_at?: string | null;
        };
        Relationships: [];
      };
      axle_configurations: {
        Row: {
          axles: number | null;
          code: string;
          double_trailer: boolean;
          max_gross_kg: number;
          trailer_axles: number;
          truck_axles: number;
          truck_types: Database['public']['Enums']['truck_type'][];
        };
        ComputedFields: never;
        Insert: {
          axles?: never;
          code: string;
          double_trailer: boolean;
          max_gross_kg: number;
          trailer_axles: number;
          truck_axles: number;
          truck_types: Database['public']['Enums']['truck_type'][];
        };
        Update: {
          axles?: never;
          code?: string;
          double_trailer?: boolean;
          max_gross_kg?: number;
          trailer_axles?: number;
          truck_axles?: number;
          truck_types?: Database['public']['Enums']['truck_type'][];
        };
        Relationships: [];
      };
      billing_events: {
        Row: {
          company_id: string | null;
          processed_at: string | null;
          received_at: string;
          stripe_event_id: string;
          summary: NonNullable<Json>;
          type: string;
        };
        ComputedFields: never;
        Insert: {
          company_id?: string | null;
          processed_at?: string | null;
          received_at?: string;
          stripe_event_id: string;
          summary?: NonNullable<Json>;
          type: string;
        };
        Update: {
          company_id?: string | null;
          processed_at?: string | null;
          received_at?: string;
          stripe_event_id?: string;
          summary?: NonNullable<Json>;
          type?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'billing_events_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'billing_events_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
        ];
      };
      business_unit_coordinators: {
        Row: {
          business_unit_id: string;
          company_id: string;
          created_at: string;
          created_by: string | null;
          profile_id: string;
        };
        ComputedFields: never;
        Insert: {
          business_unit_id: string;
          company_id: string;
          created_at?: string;
          created_by?: string | null;
          profile_id: string;
        };
        Update: {
          business_unit_id?: string;
          company_id?: string;
          created_at?: string;
          created_by?: string | null;
          profile_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'business_unit_coordinators_profile_id_fkey';
            columns: ['profile_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'business_unit_coordinators_unit_fkey';
            columns: ['company_id', 'business_unit_id'];
            isOneToOne: false;
            referencedRelation: 'business_units';
            referencedColumns: ['company_id', 'id'];
          },
        ];
      };
      business_units: {
        Row: {
          archived_at: string | null;
          company_id: string;
          created_at: string;
          created_by: string | null;
          id: string;
          is_default: boolean;
          name: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          archived_at?: string | null;
          company_id: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          is_default?: boolean;
          name: string;
          updated_at?: string;
        };
        Update: {
          archived_at?: string | null;
          company_id?: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          is_default?: boolean;
          name?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'business_units_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'business_units_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
        ];
      };
      cargo_insurance_reminders: {
        Row: {
          sent_at: string;
          trip_id: string;
        };
        ComputedFields: never;
        Insert: {
          sent_at?: string;
          trip_id: string;
        };
        Update: {
          sent_at?: string;
          trip_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'cargo_insurance_reminders_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: true;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['previous_trip_id'];
          },
          {
            foreignKeyName: 'cargo_insurance_reminders_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: true;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['trip_id'];
          },
          {
            foreignKeyName: 'cargo_insurance_reminders_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: true;
            referencedRelation: 'trips';
            referencedColumns: ['id'];
          },
        ];
      };
      carrier_publishing_holds: {
        Row: {
          company_id: string;
          created_at: string;
          created_by: string | null;
          id: string;
          lift_reason: string | null;
          lifted_at: string | null;
          lifted_by: string | null;
          reason: string;
        };
        ComputedFields: never;
        Insert: {
          company_id: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          lift_reason?: string | null;
          lifted_at?: string | null;
          lifted_by?: string | null;
          reason: string;
        };
        Update: {
          company_id?: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          lift_reason?: string | null;
          lifted_at?: string | null;
          lifted_by?: string | null;
          reason?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'carrier_publishing_holds_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'carrier_publishing_holds_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'carrier_publishing_holds_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'carrier_publishing_holds_lifted_by_fkey';
            columns: ['lifted_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      carrier_road_preferences: {
        Row: {
          archived_at: string | null;
          carrier_route_id: string | null;
          company_id: string;
          created_at: string;
          created_by: string | null;
          id: string;
          notes: string | null;
          preference: Database['public']['Enums']['road_preference'];
          segment_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          archived_at?: string | null;
          carrier_route_id?: string | null;
          company_id: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          notes?: string | null;
          preference: Database['public']['Enums']['road_preference'];
          segment_id: string;
          updated_at?: string;
        };
        Update: {
          archived_at?: string | null;
          carrier_route_id?: string | null;
          company_id?: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          notes?: string | null;
          preference?: Database['public']['Enums']['road_preference'];
          segment_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'carrier_road_preferences_carrier_route_id_fkey';
            columns: ['carrier_route_id'];
            isOneToOne: false;
            referencedRelation: 'carrier_routes';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'carrier_road_preferences_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'carrier_road_preferences_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'carrier_road_preferences_segment_id_fkey';
            columns: ['segment_id'];
            isOneToOne: false;
            referencedRelation: 'road_segments';
            referencedColumns: ['id'];
          },
        ];
      };
      carrier_routes: {
        Row: {
          archived_at: string | null;
          company_id: string;
          created_at: string;
          destination_city: string;
          destination_location: unknown;
          destination_state: string;
          id: string;
          notes: string | null;
          origin_city: string;
          origin_location: unknown;
          origin_state: string;
          unit_types: Database['public']['Enums']['unit_type'][];
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          archived_at?: string | null;
          company_id: string;
          created_at?: string;
          destination_city: string;
          destination_location?: unknown;
          destination_state: string;
          id?: string;
          notes?: string | null;
          origin_city: string;
          origin_location?: unknown;
          origin_state: string;
          unit_types?: Database['public']['Enums']['unit_type'][];
          updated_at?: string;
        };
        Update: {
          archived_at?: string | null;
          company_id?: string;
          created_at?: string;
          destination_city?: string;
          destination_location?: unknown;
          destination_state?: string;
          id?: string;
          notes?: string | null;
          origin_city?: string;
          origin_location?: unknown;
          origin_state?: string;
          unit_types?: Database['public']['Enums']['unit_type'][];
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'carrier_routes_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'carrier_routes_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
        ];
      };
      changelog_entries: {
        Row: {
          created_at: string;
          id: string;
          merged_at: string;
          summary: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          merged_at: string;
          summary: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          merged_at?: string;
          summary?: string;
        };
        Relationships: [];
      };
      client_members: {
        Row: {
          active: boolean;
          company_id: string;
          created_at: string;
          deactivated_at: string | null;
          deactivated_by: string | null;
          invitation_id: string | null;
          invited_by: string | null;
          is_principal: boolean;
          password_changed_at: string | null;
          protected_until: string | null;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          active?: boolean;
          company_id: string;
          created_at?: string;
          deactivated_at?: string | null;
          deactivated_by?: string | null;
          invitation_id?: string | null;
          invited_by?: string | null;
          is_principal?: boolean;
          password_changed_at?: string | null;
          protected_until?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          active?: boolean;
          company_id?: string;
          created_at?: string;
          deactivated_at?: string | null;
          deactivated_by?: string | null;
          invitation_id?: string | null;
          invited_by?: string | null;
          is_principal?: boolean;
          password_changed_at?: string | null;
          protected_until?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'client_members_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'client_members_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'client_members_invitation_id_fkey';
            columns: ['invitation_id'];
            isOneToOne: false;
            referencedRelation: 'invitations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'client_members_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: true;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      client_permission_keys: {
        Row: {
          description: string;
          perm: string;
          requires: string | null;
        };
        ComputedFields: never;
        Insert: {
          description: string;
          perm: string;
          requires?: string | null;
        };
        Update: {
          description?: string;
          perm?: string;
          requires?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'client_permission_keys_requires_fkey';
            columns: ['requires'];
            isOneToOne: false;
            referencedRelation: 'client_permission_keys';
            referencedColumns: ['perm'];
          },
        ];
      };
      client_permissions: {
        Row: {
          granted_at: string;
          granted_by: string | null;
          perm: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          granted_at?: string;
          granted_by?: string | null;
          perm: string;
          user_id: string;
        };
        Update: {
          granted_at?: string;
          granted_by?: string | null;
          perm?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'client_permissions_perm_fkey';
            columns: ['perm'];
            isOneToOne: false;
            referencedRelation: 'client_permission_keys';
            referencedColumns: ['perm'];
          },
          {
            foreignKeyName: 'client_permissions_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'client_members';
            referencedColumns: ['user_id'];
          },
        ];
      };
      companies: {
        Row: {
          address: string | null;
          archived_at: string | null;
          commission_bps: number | null;
          contact_email: string | null;
          contact_name: string | null;
          contact_phone: string | null;
          created_at: string;
          created_by: string | null;
          fiscal_exterior_number: string | null;
          fiscal_interior_number: string | null;
          fiscal_municipality: string | null;
          fiscal_neighborhood: string | null;
          fiscal_postal_code: string | null;
          fiscal_state: string | null;
          fiscal_street: string | null;
          id: string;
          is_owner_operator: boolean;
          legal_name: string;
          legal_representative_name: string | null;
          payment_terms_days: number | null;
          rfc: string;
          status: Database['public']['Enums']['verification_status'];
          status_reason: string | null;
          taxpayer_type: Database['public']['Enums']['taxpayer_type'];
          type: Database['public']['Enums']['company_type'];
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          address?: string | null;
          archived_at?: string | null;
          commission_bps?: number | null;
          contact_email?: string | null;
          contact_name?: string | null;
          contact_phone?: string | null;
          created_at?: string;
          created_by?: string | null;
          fiscal_exterior_number?: string | null;
          fiscal_interior_number?: string | null;
          fiscal_municipality?: string | null;
          fiscal_neighborhood?: string | null;
          fiscal_postal_code?: string | null;
          fiscal_state?: string | null;
          fiscal_street?: string | null;
          id?: string;
          is_owner_operator?: boolean;
          legal_name: string;
          legal_representative_name?: string | null;
          payment_terms_days?: number | null;
          rfc: string;
          status?: Database['public']['Enums']['verification_status'];
          status_reason?: string | null;
          taxpayer_type: Database['public']['Enums']['taxpayer_type'];
          type: Database['public']['Enums']['company_type'];
          updated_at?: string;
        };
        Update: {
          address?: string | null;
          archived_at?: string | null;
          commission_bps?: number | null;
          contact_email?: string | null;
          contact_name?: string | null;
          contact_phone?: string | null;
          created_at?: string;
          created_by?: string | null;
          fiscal_exterior_number?: string | null;
          fiscal_interior_number?: string | null;
          fiscal_municipality?: string | null;
          fiscal_neighborhood?: string | null;
          fiscal_postal_code?: string | null;
          fiscal_state?: string | null;
          fiscal_street?: string | null;
          id?: string;
          is_owner_operator?: boolean;
          legal_name?: string;
          legal_representative_name?: string | null;
          payment_terms_days?: number | null;
          rfc?: string;
          status?: Database['public']['Enums']['verification_status'];
          status_reason?: string | null;
          taxpayer_type?: Database['public']['Enums']['taxpayer_type'];
          type?: Database['public']['Enums']['company_type'];
          updated_at?: string;
        };
        Relationships: [];
      };
      company_subscriptions: {
        Row: {
          cancel_at_period_end: boolean;
          checkout_expires_at: string | null;
          checkout_lease_id: string | null;
          checkout_lease_until: string | null;
          checkout_price_id: string | null;
          checkout_session_id: string | null;
          checkout_url: string | null;
          company_id: string;
          created_at: string;
          current_period_end: string | null;
          last_fetched_at: string | null;
          plan_id: string | null;
          status: Database['public']['Enums']['subscription_status'];
          stripe_customer_id: string | null;
          stripe_subscription_id: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          cancel_at_period_end?: boolean;
          checkout_expires_at?: string | null;
          checkout_lease_id?: string | null;
          checkout_lease_until?: string | null;
          checkout_price_id?: string | null;
          checkout_session_id?: string | null;
          checkout_url?: string | null;
          company_id: string;
          created_at?: string;
          current_period_end?: string | null;
          last_fetched_at?: string | null;
          plan_id?: string | null;
          status?: Database['public']['Enums']['subscription_status'];
          stripe_customer_id?: string | null;
          stripe_subscription_id?: string | null;
          updated_at?: string;
        };
        Update: {
          cancel_at_period_end?: boolean;
          checkout_expires_at?: string | null;
          checkout_lease_id?: string | null;
          checkout_lease_until?: string | null;
          checkout_price_id?: string | null;
          checkout_session_id?: string | null;
          checkout_url?: string | null;
          company_id?: string;
          created_at?: string;
          current_period_end?: string | null;
          last_fetched_at?: string | null;
          plan_id?: string | null;
          status?: Database['public']['Enums']['subscription_status'];
          stripe_customer_id?: string | null;
          stripe_subscription_id?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'company_subscriptions_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: true;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'company_subscriptions_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: true;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'company_subscriptions_plan_id_fkey';
            columns: ['plan_id'];
            isOneToOne: false;
            referencedRelation: 'subscription_plans';
            referencedColumns: ['id'];
          },
        ];
      };
      conversations: {
        Row: {
          carrier_company_id: string;
          created_at: string;
          id: string;
          kind: Database['public']['Enums']['conversation_kind'];
          last_message_at: string | null;
          load_id: string;
          negotiation_id: string | null;
          shipper_company_id: string;
          trip_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          carrier_company_id: string;
          created_at?: string;
          id?: string;
          kind: Database['public']['Enums']['conversation_kind'];
          last_message_at?: string | null;
          load_id: string;
          negotiation_id?: string | null;
          shipper_company_id: string;
          trip_id?: string | null;
        };
        Update: {
          carrier_company_id?: string;
          created_at?: string;
          id?: string;
          kind?: Database['public']['Enums']['conversation_kind'];
          last_message_at?: string | null;
          load_id?: string;
          negotiation_id?: string | null;
          shipper_company_id?: string;
          trip_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'conversations_carrier_company_id_fkey';
            columns: ['carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'conversations_carrier_company_id_fkey';
            columns: ['carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'conversations_load_id_fkey';
            columns: ['load_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_load_times';
            referencedColumns: ['load_id'];
          },
          {
            foreignKeyName: 'conversations_load_id_fkey';
            columns: ['load_id'];
            isOneToOne: false;
            referencedRelation: 'loads';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'conversations_negotiation_fkey';
            columns: ['negotiation_id', 'load_id', 'shipper_company_id', 'carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'negotiations';
            referencedColumns: ['id', 'load_id', 'shipper_company_id', 'carrier_company_id'];
          },
          {
            foreignKeyName: 'conversations_shipper_company_id_fkey';
            columns: ['shipper_company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'conversations_shipper_company_id_fkey';
            columns: ['shipper_company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'conversations_trip_fkey';
            columns: ['trip_id', 'load_id', 'shipper_company_id', 'carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: [
              'previous_trip_id',
              'load_id',
              'shipper_company_id',
              'carrier_company_id',
            ];
          },
          {
            foreignKeyName: 'conversations_trip_fkey';
            columns: ['trip_id', 'load_id', 'shipper_company_id', 'carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['trip_id', 'load_id', 'shipper_company_id', 'carrier_company_id'];
          },
          {
            foreignKeyName: 'conversations_trip_fkey';
            columns: ['trip_id', 'load_id', 'shipper_company_id', 'carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'trips';
            referencedColumns: ['id', 'load_id', 'shipper_company_id', 'carrier_company_id'];
          },
        ];
      };
      document_expiry_notices: {
        Row: {
          document_id: string;
          expires_at: string;
          notified_at: string;
          threshold_days: number;
        };
        ComputedFields: never;
        Insert: {
          document_id: string;
          expires_at: string;
          notified_at?: string;
          threshold_days: number;
        };
        Update: {
          document_id?: string;
          expires_at?: string;
          notified_at?: string;
          threshold_days?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'document_expiry_notices_document_id_fkey';
            columns: ['document_id'];
            isOneToOne: false;
            referencedRelation: 'documents';
            referencedColumns: ['id'];
          },
        ];
      };
      document_requirements: {
        Row: {
          archived_at: string | null;
          auto_review_eligible: boolean;
          code: string;
          company_type: Database['public']['Enums']['company_type'] | null;
          created_at: string;
          description: string | null;
          id: string;
          is_required: boolean;
          name: string;
          optional_for: Database['public']['Enums']['company_type'][];
          owner_type: Database['public']['Enums']['document_owner_type'];
          requires_expiry: boolean;
          shareable_with_shipper: boolean;
          sort_order: number;
          taxpayer_type: Database['public']['Enums']['taxpayer_type'] | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          archived_at?: string | null;
          auto_review_eligible?: boolean;
          code: string;
          company_type?: Database['public']['Enums']['company_type'] | null;
          created_at?: string;
          description?: string | null;
          id?: string;
          is_required?: boolean;
          name: string;
          optional_for?: Database['public']['Enums']['company_type'][];
          owner_type: Database['public']['Enums']['document_owner_type'];
          requires_expiry?: boolean;
          shareable_with_shipper?: boolean;
          sort_order?: number;
          taxpayer_type?: Database['public']['Enums']['taxpayer_type'] | null;
          updated_at?: string;
        };
        Update: {
          archived_at?: string | null;
          auto_review_eligible?: boolean;
          code?: string;
          company_type?: Database['public']['Enums']['company_type'] | null;
          created_at?: string;
          description?: string | null;
          id?: string;
          is_required?: boolean;
          name?: string;
          optional_for?: Database['public']['Enums']['company_type'][];
          owner_type?: Database['public']['Enums']['document_owner_type'];
          requires_expiry?: boolean;
          shareable_with_shipper?: boolean;
          sort_order?: number;
          taxpayer_type?: Database['public']['Enums']['taxpayer_type'] | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      document_share_views: {
        Row: {
          id: string;
          share_id: string;
          viewed_at: string;
          viewer_id: string;
        };
        ComputedFields: never;
        Insert: {
          id?: string;
          share_id: string;
          viewed_at?: string;
          viewer_id: string;
        };
        Update: {
          id?: string;
          share_id?: string;
          viewed_at?: string;
          viewer_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'document_share_views_share_id_fkey';
            columns: ['share_id'];
            isOneToOne: false;
            referencedRelation: 'document_shares';
            referencedColumns: ['id'];
          },
        ];
      };
      document_shares: {
        Row: {
          carrier_company_id: string;
          document_id: string;
          granted_at: string;
          granted_reason: Database['public']['Enums']['document_share_reason'];
          id: string;
          owner_id: string;
          owner_type: Database['public']['Enums']['document_owner_type'];
          revoked_at: string | null;
          revoked_by: string | null;
          revoked_reason: Database['public']['Enums']['document_share_revoke_reason'] | null;
          shipper_company_id: string;
          trip_id: string;
        };
        ComputedFields: never;
        Insert: {
          carrier_company_id: string;
          document_id: string;
          granted_at?: string;
          granted_reason: Database['public']['Enums']['document_share_reason'];
          id?: string;
          owner_id: string;
          owner_type: Database['public']['Enums']['document_owner_type'];
          revoked_at?: string | null;
          revoked_by?: string | null;
          revoked_reason?: Database['public']['Enums']['document_share_revoke_reason'] | null;
          shipper_company_id: string;
          trip_id: string;
        };
        Update: {
          carrier_company_id?: string;
          document_id?: string;
          granted_at?: string;
          granted_reason?: Database['public']['Enums']['document_share_reason'];
          id?: string;
          owner_id?: string;
          owner_type?: Database['public']['Enums']['document_owner_type'];
          revoked_at?: string | null;
          revoked_by?: string | null;
          revoked_reason?: Database['public']['Enums']['document_share_revoke_reason'] | null;
          shipper_company_id?: string;
          trip_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'document_shares_carrier_company_id_fkey';
            columns: ['carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'document_shares_carrier_company_id_fkey';
            columns: ['carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'document_shares_document_id_fkey';
            columns: ['document_id'];
            isOneToOne: false;
            referencedRelation: 'documents';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'document_shares_shipper_company_id_fkey';
            columns: ['shipper_company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'document_shares_shipper_company_id_fkey';
            columns: ['shipper_company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'document_shares_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['previous_trip_id'];
          },
          {
            foreignKeyName: 'document_shares_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['trip_id'];
          },
          {
            foreignKeyName: 'document_shares_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'trips';
            referencedColumns: ['id'];
          },
        ];
      };
      document_source_checks: {
        Row: {
          approved_at: string | null;
          attempts: number;
          checked_at: string | null;
          claimed_at: string;
          document_id: string;
          legal_name: string;
          next_attempt_at: string | null;
          qr_url: string | null;
          reasons: string[];
          replaced_document_id: string | null;
          reverted_at: string | null;
          reverted_by: string | null;
          rfc: string;
          state: string;
          token: string | null;
        };
        ComputedFields: never;
        Insert: {
          approved_at?: string | null;
          attempts?: number;
          checked_at?: string | null;
          claimed_at?: string;
          document_id: string;
          legal_name: string;
          next_attempt_at?: string | null;
          qr_url?: string | null;
          reasons?: string[];
          replaced_document_id?: string | null;
          reverted_at?: string | null;
          reverted_by?: string | null;
          rfc: string;
          state: string;
          token?: string | null;
        };
        Update: {
          approved_at?: string | null;
          attempts?: number;
          checked_at?: string | null;
          claimed_at?: string;
          document_id?: string;
          legal_name?: string;
          next_attempt_at?: string | null;
          qr_url?: string | null;
          reasons?: string[];
          replaced_document_id?: string | null;
          reverted_at?: string | null;
          reverted_by?: string | null;
          rfc?: string;
          state?: string;
          token?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'document_source_checks_document_id_fkey';
            columns: ['document_id'];
            isOneToOne: true;
            referencedRelation: 'documents';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'document_source_checks_replaced_document_id_fkey';
            columns: ['replaced_document_id'];
            isOneToOne: false;
            referencedRelation: 'documents';
            referencedColumns: ['id'];
          },
        ];
      };
      documents: {
        Row: {
          archived_at: string | null;
          company_id: string;
          created_at: string;
          csf_qr_url: string | null;
          expires_at: string | null;
          file_name: string | null;
          id: string;
          ine_qr_url: string | null;
          mime_type: string | null;
          owner_id: string;
          owner_type: Database['public']['Enums']['document_owner_type'];
          requirement_id: string;
          review_notes: string | null;
          review_source: Database['public']['Enums']['document_review_source'];
          reviewed_at: string | null;
          reviewed_by: string | null;
          size_bytes: number | null;
          status: Database['public']['Enums']['verification_status'];
          storage_path: string;
          submitted_by: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          archived_at?: string | null;
          company_id: string;
          created_at?: string;
          csf_qr_url?: string | null;
          expires_at?: string | null;
          file_name?: string | null;
          id?: string;
          ine_qr_url?: string | null;
          mime_type?: string | null;
          owner_id: string;
          owner_type: Database['public']['Enums']['document_owner_type'];
          requirement_id: string;
          review_notes?: string | null;
          review_source?: Database['public']['Enums']['document_review_source'];
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          size_bytes?: number | null;
          status?: Database['public']['Enums']['verification_status'];
          storage_path: string;
          submitted_by?: string | null;
          updated_at?: string;
        };
        Update: {
          archived_at?: string | null;
          company_id?: string;
          created_at?: string;
          csf_qr_url?: string | null;
          expires_at?: string | null;
          file_name?: string | null;
          id?: string;
          ine_qr_url?: string | null;
          mime_type?: string | null;
          owner_id?: string;
          owner_type?: Database['public']['Enums']['document_owner_type'];
          requirement_id?: string;
          review_notes?: string | null;
          review_source?: Database['public']['Enums']['document_review_source'];
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          size_bytes?: number | null;
          status?: Database['public']['Enums']['verification_status'];
          storage_path?: string;
          submitted_by?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'documents_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'documents_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'documents_requirement_id_fkey';
            columns: ['requirement_id'];
            isOneToOne: false;
            referencedRelation: 'document_requirements';
            referencedColumns: ['id'];
          },
        ];
      };
      finance_budgets: {
        Row: {
          amount_cents: number;
          created_at: string;
          created_by: string | null;
          id: string;
          kind: string;
          month: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          amount_cents: number;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          kind: string;
          month: string;
          updated_at?: string;
        };
        Update: {
          amount_cents?: number;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          kind?: string;
          month?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      finance_expenses: {
        Row: {
          amount_cents: number;
          created_at: string;
          created_by: string | null;
          description: string;
          id: string;
          kind: string;
          paid_on: string | null;
          spent_on: string;
          trip_id: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          amount_cents: number;
          created_at?: string;
          created_by?: string | null;
          description: string;
          id?: string;
          kind: string;
          paid_on?: string | null;
          spent_on: string;
          trip_id?: string | null;
          updated_at?: string;
        };
        Update: {
          amount_cents?: number;
          created_at?: string;
          created_by?: string | null;
          description?: string;
          id?: string;
          kind?: string;
          paid_on?: string | null;
          spent_on?: string;
          trip_id?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'finance_expenses_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['previous_trip_id'];
          },
          {
            foreignKeyName: 'finance_expenses_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['trip_id'];
          },
          {
            foreignKeyName: 'finance_expenses_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'trips';
            referencedColumns: ['id'];
          },
        ];
      };
      finance_fixed_costs: {
        Row: {
          amount_cents: number;
          created_at: string;
          created_by: string | null;
          ends_on: string | null;
          id: string;
          kind: string;
          name: string;
          starts_on: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          amount_cents: number;
          created_at?: string;
          created_by?: string | null;
          ends_on?: string | null;
          id?: string;
          kind: string;
          name: string;
          starts_on: string;
          updated_at?: string;
        };
        Update: {
          amount_cents?: number;
          created_at?: string;
          created_by?: string | null;
          ends_on?: string | null;
          id?: string;
          kind?: string;
          name?: string;
          starts_on?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      freight_invoices: {
        Row: {
          cfdi_uuid: string;
          created_at: string;
          currency: string;
          direction: Database['public']['Enums']['freight_invoice_direction'];
          id: string;
          issued_at: string;
          issuer_rfc: string;
          pdf_path: string | null;
          provider: string;
          receiver_rfc: string;
          total_cents: number;
          trip_id: string;
          uploaded_by: string | null;
          validation: Database['public']['Enums']['freight_invoice_validation'];
          xml_path: string;
        };
        ComputedFields: never;
        Insert: {
          cfdi_uuid: string;
          created_at?: string;
          currency: string;
          direction: Database['public']['Enums']['freight_invoice_direction'];
          id?: string;
          issued_at: string;
          issuer_rfc: string;
          pdf_path?: string | null;
          provider?: string;
          receiver_rfc: string;
          total_cents: number;
          trip_id: string;
          uploaded_by?: string | null;
          validation: Database['public']['Enums']['freight_invoice_validation'];
          xml_path: string;
        };
        Update: {
          cfdi_uuid?: string;
          created_at?: string;
          currency?: string;
          direction?: Database['public']['Enums']['freight_invoice_direction'];
          id?: string;
          issued_at?: string;
          issuer_rfc?: string;
          pdf_path?: string | null;
          provider?: string;
          receiver_rfc?: string;
          total_cents?: number;
          trip_id?: string;
          uploaded_by?: string | null;
          validation?: Database['public']['Enums']['freight_invoice_validation'];
          xml_path?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'freight_invoices_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['previous_trip_id'];
          },
          {
            foreignKeyName: 'freight_invoices_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['trip_id'];
          },
          {
            foreignKeyName: 'freight_invoices_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'trips';
            referencedColumns: ['id'];
          },
        ];
      };
      freight_ledgers: {
        Row: {
          carrier_due_on: string | null;
          carrier_net_cents: number;
          carrier_paid_cents: number;
          carrier_status: Database['public']['Enums']['freight_carrier_status'];
          client_amount_cents: number;
          client_due_on: string | null;
          client_paid_cents: number;
          client_status: Database['public']['Enums']['freight_client_status'];
          client_terms_days: number | null;
          commission_bps: number;
          commission_cents: number;
          created_at: string;
          id: string;
          margin_cents: number;
          needs_review: boolean;
          quick_pay_approved_at: string | null;
          quick_pay_approved_by: string | null;
          quick_pay_fee_bps: number | null;
          quick_pay_fee_cents: number | null;
          quick_pay_rejected_at: string | null;
          quick_pay_rejection_reason: string | null;
          quick_pay_requested_at: string | null;
          quick_pay_requested_by: string | null;
          review_note: string | null;
          trip_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          carrier_due_on?: string | null;
          carrier_net_cents: number;
          carrier_paid_cents?: number;
          carrier_status?: Database['public']['Enums']['freight_carrier_status'];
          client_amount_cents: number;
          client_due_on?: string | null;
          client_paid_cents?: number;
          client_status?: Database['public']['Enums']['freight_client_status'];
          client_terms_days?: number | null;
          commission_bps: number;
          commission_cents: number;
          created_at?: string;
          id?: string;
          margin_cents?: number;
          needs_review?: boolean;
          quick_pay_approved_at?: string | null;
          quick_pay_approved_by?: string | null;
          quick_pay_fee_bps?: number | null;
          quick_pay_fee_cents?: number | null;
          quick_pay_rejected_at?: string | null;
          quick_pay_rejection_reason?: string | null;
          quick_pay_requested_at?: string | null;
          quick_pay_requested_by?: string | null;
          review_note?: string | null;
          trip_id: string;
          updated_at?: string;
        };
        Update: {
          carrier_due_on?: string | null;
          carrier_net_cents?: number;
          carrier_paid_cents?: number;
          carrier_status?: Database['public']['Enums']['freight_carrier_status'];
          client_amount_cents?: number;
          client_due_on?: string | null;
          client_paid_cents?: number;
          client_status?: Database['public']['Enums']['freight_client_status'];
          client_terms_days?: number | null;
          commission_bps?: number;
          commission_cents?: number;
          created_at?: string;
          id?: string;
          margin_cents?: number;
          needs_review?: boolean;
          quick_pay_approved_at?: string | null;
          quick_pay_approved_by?: string | null;
          quick_pay_fee_bps?: number | null;
          quick_pay_fee_cents?: number | null;
          quick_pay_rejected_at?: string | null;
          quick_pay_rejection_reason?: string | null;
          quick_pay_requested_at?: string | null;
          quick_pay_requested_by?: string | null;
          review_note?: string | null;
          trip_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'freight_ledgers_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: true;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['previous_trip_id'];
          },
          {
            foreignKeyName: 'freight_ledgers_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: true;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['trip_id'];
          },
          {
            foreignKeyName: 'freight_ledgers_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: true;
            referencedRelation: 'trips';
            referencedColumns: ['id'];
          },
        ];
      };
      freight_payment_reversals: {
        Row: {
          created_at: string;
          id: string;
          payment_id: string;
          reason: string;
          reversed_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          payment_id: string;
          reason: string;
          reversed_by?: string | null;
        };
        Update: {
          created_at?: string;
          id?: string;
          payment_id?: string;
          reason?: string;
          reversed_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'freight_payment_reversals_payment_id_fkey';
            columns: ['payment_id'];
            isOneToOne: true;
            referencedRelation: 'freight_payments';
            referencedColumns: ['id'];
          },
        ];
      };
      freight_payments: {
        Row: {
          amount_cents: number;
          created_at: string;
          direction: Database['public']['Enums']['freight_payment_direction'];
          id: string;
          ledger_id: string;
          note: string | null;
          paid_on: string;
          recorded_by: string | null;
          spei_reference: string;
        };
        ComputedFields: never;
        Insert: {
          amount_cents: number;
          created_at?: string;
          direction: Database['public']['Enums']['freight_payment_direction'];
          id?: string;
          ledger_id: string;
          note?: string | null;
          paid_on: string;
          recorded_by?: string | null;
          spei_reference: string;
        };
        Update: {
          amount_cents?: number;
          created_at?: string;
          direction?: Database['public']['Enums']['freight_payment_direction'];
          id?: string;
          ledger_id?: string;
          note?: string | null;
          paid_on?: string;
          recorded_by?: string | null;
          spei_reference?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'freight_payments_ledger_id_fkey';
            columns: ['ledger_id'];
            isOneToOne: false;
            referencedRelation: 'freight_ledgers';
            referencedColumns: ['id'];
          },
        ];
      };
      incidents: {
        Row: {
          created_at: string;
          description: string;
          device_occurred_at: string | null;
          id: string;
          kind: Database['public']['Enums']['incident_kind'];
          latitude: number | null;
          location: unknown;
          longitude: number | null;
          occurred_at: string;
          reported_by: string | null;
          reporter_role: Database['public']['Enums']['user_role'];
          resolution: string | null;
          resolved_at: string | null;
          resolved_by: string | null;
          status: Database['public']['Enums']['incident_status'];
          trip_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          description: string;
          device_occurred_at?: string | null;
          id?: string;
          kind: Database['public']['Enums']['incident_kind'];
          latitude?: number | null;
          location?: never;
          longitude?: number | null;
          occurred_at: string;
          reported_by?: string | null;
          reporter_role: Database['public']['Enums']['user_role'];
          resolution?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          status?: Database['public']['Enums']['incident_status'];
          trip_id: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          description?: string;
          device_occurred_at?: string | null;
          id?: string;
          kind?: Database['public']['Enums']['incident_kind'];
          latitude?: number | null;
          location?: never;
          longitude?: number | null;
          occurred_at?: string;
          reported_by?: string | null;
          reporter_role?: Database['public']['Enums']['user_role'];
          resolution?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          status?: Database['public']['Enums']['incident_status'];
          trip_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'incidents_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['previous_trip_id'];
          },
          {
            foreignKeyName: 'incidents_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['trip_id'];
          },
          {
            foreignKeyName: 'incidents_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'trips';
            referencedColumns: ['id'];
          },
        ];
      };
      invitations: {
        Row: {
          accepted_at: string | null;
          accepted_by: string | null;
          business_unit_ids: string[];
          client_permissions: string[] | null;
          company_id: string | null;
          created_at: string;
          created_by: string | null;
          expires_at: string;
          from_platform: boolean;
          id: string;
          invitee_name: string | null;
          invitee_phone: string | null;
          kind: Database['public']['Enums']['invitation_kind'];
          operator_id: string | null;
          revoked_at: string | null;
          token_hash: string;
          client_invitation_alive: boolean | null;
        };
        ComputedFields: 'client_invitation_alive';
        Insert: {
          accepted_at?: string | null;
          accepted_by?: string | null;
          business_unit_ids: string[];
          client_permissions?: string[] | null;
          company_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          expires_at: string;
          from_platform?: boolean;
          id?: string;
          invitee_name?: string | null;
          invitee_phone?: string | null;
          kind: Database['public']['Enums']['invitation_kind'];
          operator_id?: string | null;
          revoked_at?: string | null;
          token_hash: string;
        };
        Update: {
          accepted_at?: string | null;
          accepted_by?: string | null;
          business_unit_ids?: string[];
          client_permissions?: string[] | null;
          company_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          expires_at?: string;
          from_platform?: boolean;
          id?: string;
          invitee_name?: string | null;
          invitee_phone?: string | null;
          kind?: Database['public']['Enums']['invitation_kind'];
          operator_id?: string | null;
          revoked_at?: string | null;
          token_hash?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'invitations_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'invitations_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'invitations_operator_fkey';
            columns: ['company_id', 'operator_id'];
            isOneToOne: false;
            referencedRelation: 'operators';
            referencedColumns: ['company_id', 'id'];
          },
        ];
      };
      license_unit_compatibility: {
        Row: {
          allowed: boolean;
          id: string;
          license_type: Database['public']['Enums']['license_type'];
          updated_at: string;
          vehicle_kind: Database['public']['Enums']['vehicle_kind'];
        };
        ComputedFields: never;
        Insert: {
          allowed?: boolean;
          id?: string;
          license_type: Database['public']['Enums']['license_type'];
          updated_at?: string;
          vehicle_kind: Database['public']['Enums']['vehicle_kind'];
        };
        Update: {
          allowed?: boolean;
          id?: string;
          license_type?: Database['public']['Enums']['license_type'];
          updated_at?: string;
          vehicle_kind?: Database['public']['Enums']['vehicle_kind'];
        };
        Relationships: [];
      };
      load_changes: {
        Row: {
          carrier_price_before_cents: number | null;
          changed_at: string;
          changed_by: string | null;
          changes: NonNullable<Json>;
          client_price_before_cents: number | null;
          id: string;
          load_id: string;
          load_status_before: Database['public']['Enums']['load_status'];
          offers_closed: number;
          price_withdrawn: boolean;
          quote_status_before: Database['public']['Enums']['brokered_quote_status'] | null;
          revision: number;
        };
        ComputedFields: never;
        Insert: {
          carrier_price_before_cents?: number | null;
          changed_at?: string;
          changed_by?: string | null;
          changes: NonNullable<Json>;
          client_price_before_cents?: number | null;
          id?: string;
          load_id: string;
          load_status_before: Database['public']['Enums']['load_status'];
          offers_closed?: number;
          price_withdrawn?: boolean;
          quote_status_before?: Database['public']['Enums']['brokered_quote_status'] | null;
          revision: number;
        };
        Update: {
          carrier_price_before_cents?: number | null;
          changed_at?: string;
          changed_by?: string | null;
          changes?: NonNullable<Json>;
          client_price_before_cents?: number | null;
          id?: string;
          load_id?: string;
          load_status_before?: Database['public']['Enums']['load_status'];
          offers_closed?: number;
          price_withdrawn?: boolean;
          quote_status_before?: Database['public']['Enums']['brokered_quote_status'] | null;
          revision?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'load_changes_load_id_fkey';
            columns: ['load_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_load_times';
            referencedColumns: ['load_id'];
          },
          {
            foreignKeyName: 'load_changes_load_id_fkey';
            columns: ['load_id'];
            isOneToOne: false;
            referencedRelation: 'loads';
            referencedColumns: ['id'];
          },
        ];
      };
      load_client_prices: {
        Row: {
          approved_at: string | null;
          approved_by: string | null;
          brokered: boolean;
          client_price_cents: number | null;
          created_at: string;
          id: string;
          load_id: string;
          quoted_at: string | null;
          quoted_by: string | null;
          rejected_at: string | null;
          rejection_reason: string | null;
          reopened_at: string | null;
          revision: number;
          shipper_company_id: string;
          status: Database['public']['Enums']['brokered_quote_status'];
          target_price_cents: number | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          approved_at?: string | null;
          approved_by?: string | null;
          brokered?: boolean;
          client_price_cents?: number | null;
          created_at?: string;
          id?: string;
          load_id: string;
          quoted_at?: string | null;
          quoted_by?: string | null;
          rejected_at?: string | null;
          rejection_reason?: string | null;
          reopened_at?: string | null;
          revision?: number;
          shipper_company_id: string;
          status?: Database['public']['Enums']['brokered_quote_status'];
          target_price_cents?: number | null;
          updated_at?: string;
        };
        Update: {
          approved_at?: string | null;
          approved_by?: string | null;
          brokered?: boolean;
          client_price_cents?: number | null;
          created_at?: string;
          id?: string;
          load_id?: string;
          quoted_at?: string | null;
          quoted_by?: string | null;
          rejected_at?: string | null;
          rejection_reason?: string | null;
          reopened_at?: string | null;
          revision?: number;
          shipper_company_id?: string;
          status?: Database['public']['Enums']['brokered_quote_status'];
          target_price_cents?: number | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'load_client_prices_brokered_fkey';
            columns: ['load_id', 'brokered'];
            isOneToOne: false;
            referencedRelation: 'loads';
            referencedColumns: ['id', 'brokered'];
          },
          {
            foreignKeyName: 'load_client_prices_load_fkey';
            columns: ['load_id', 'shipper_company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_load_times';
            referencedColumns: ['load_id', 'shipper_company_id'];
          },
          {
            foreignKeyName: 'load_client_prices_load_fkey';
            columns: ['load_id', 'shipper_company_id'];
            isOneToOne: false;
            referencedRelation: 'loads';
            referencedColumns: ['id', 'shipper_company_id'];
          },
        ];
      };
      load_private_details: {
        Row: {
          created_at: string;
          declared_value_cents: number | null;
          insurance_requirements: string | null;
          load_id: string;
          manager_notes: string | null;
          requirements_text: string | null;
          tolls_cents: number | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          declared_value_cents?: number | null;
          insurance_requirements?: string | null;
          load_id: string;
          manager_notes?: string | null;
          requirements_text?: string | null;
          tolls_cents?: number | null;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          declared_value_cents?: number | null;
          insurance_requirements?: string | null;
          load_id?: string;
          manager_notes?: string | null;
          requirements_text?: string | null;
          tolls_cents?: number | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'load_private_details_load_id_fkey';
            columns: ['load_id'];
            isOneToOne: true;
            referencedRelation: 'kpi_load_times';
            referencedColumns: ['load_id'];
          },
          {
            foreignKeyName: 'load_private_details_load_id_fkey';
            columns: ['load_id'];
            isOneToOne: true;
            referencedRelation: 'loads';
            referencedColumns: ['id'];
          },
        ];
      };
      load_responsibles: {
        Row: {
          assigned_at: string;
          assigned_by: string | null;
          load_id: string;
          responsible_id: string;
        };
        ComputedFields: never;
        Insert: {
          assigned_at?: string;
          assigned_by?: string | null;
          load_id: string;
          responsible_id: string;
        };
        Update: {
          assigned_at?: string;
          assigned_by?: string | null;
          load_id?: string;
          responsible_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'load_responsibles_load_id_fkey';
            columns: ['load_id'];
            isOneToOne: true;
            referencedRelation: 'kpi_load_times';
            referencedColumns: ['load_id'];
          },
          {
            foreignKeyName: 'load_responsibles_load_id_fkey';
            columns: ['load_id'];
            isOneToOne: true;
            referencedRelation: 'loads';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'load_responsibles_responsible_id_fkey';
            columns: ['responsible_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      loads: {
        Row: {
          accepted_offer_id: string | null;
          agreed_price_cents: number | null;
          archived_at: string | null;
          axle_configuration: string | null;
          body_length_ft: number | null;
          body_type: Database['public']['Enums']['unit_type'] | null;
          brokered: boolean;
          cancellation_reason: string | null;
          cancelled_at: string | null;
          cargo_type: Database['public']['Enums']['cargo_type'];
          carrier_company_id: string | null;
          contracted_at: string | null;
          created_at: string;
          created_by: string | null;
          delivery_window_end: string;
          delivery_window_start: string;
          description: string;
          destination_address: string;
          destination_city: string;
          destination_lat: number;
          destination_lng: number;
          destination_location: unknown;
          destination_place_id: string | null;
          destination_state: string;
          double_trailer: boolean | null;
          id: string;
          loading_minutes: number | null;
          notes: string | null;
          origin_address: string;
          origin_city: string;
          origin_lat: number;
          origin_lng: number;
          origin_location: unknown;
          origin_place_id: string | null;
          origin_state: string;
          pickup_window_end: string;
          pickup_window_start: string;
          proposed_price_cents: number;
          published_at: string | null;
          shipper_company_id: string;
          special_requirements: Database['public']['Enums']['special_requirement'][];
          status: Database['public']['Enums']['load_status'];
          truck_type: Database['public']['Enums']['truck_type'] | null;
          unit_type: Database['public']['Enums']['unit_type'];
          unloading_minutes: number | null;
          updated_at: string;
          volume_m3: number | null;
          weight_kg: number;
          log_load_correction: undefined | null;
          share_link_public_load: Json | null;
        };
        ComputedFields: 'log_load_correction' | 'share_link_public_load';
        Insert: {
          accepted_offer_id?: string | null;
          agreed_price_cents?: number | null;
          archived_at?: string | null;
          axle_configuration?: string | null;
          body_length_ft?: number | null;
          body_type?: Database['public']['Enums']['unit_type'] | null;
          brokered?: boolean;
          cancellation_reason?: string | null;
          cancelled_at?: string | null;
          cargo_type: Database['public']['Enums']['cargo_type'];
          carrier_company_id?: string | null;
          contracted_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          delivery_window_end: string;
          delivery_window_start: string;
          description: string;
          destination_address: string;
          destination_city: string;
          destination_lat: number;
          destination_lng: number;
          destination_location?: never;
          destination_place_id?: string | null;
          destination_state: string;
          double_trailer?: boolean | null;
          id?: string;
          loading_minutes?: number | null;
          notes?: string | null;
          origin_address: string;
          origin_city: string;
          origin_lat: number;
          origin_lng: number;
          origin_location?: never;
          origin_place_id?: string | null;
          origin_state: string;
          pickup_window_end: string;
          pickup_window_start: string;
          proposed_price_cents: number;
          published_at?: string | null;
          shipper_company_id: string;
          special_requirements?: Database['public']['Enums']['special_requirement'][];
          status?: Database['public']['Enums']['load_status'];
          truck_type?: Database['public']['Enums']['truck_type'] | null;
          unit_type: Database['public']['Enums']['unit_type'];
          unloading_minutes?: number | null;
          updated_at?: string;
          volume_m3?: number | null;
          weight_kg: number;
        };
        Update: {
          accepted_offer_id?: string | null;
          agreed_price_cents?: number | null;
          archived_at?: string | null;
          axle_configuration?: string | null;
          body_length_ft?: number | null;
          body_type?: Database['public']['Enums']['unit_type'] | null;
          brokered?: boolean;
          cancellation_reason?: string | null;
          cancelled_at?: string | null;
          cargo_type?: Database['public']['Enums']['cargo_type'];
          carrier_company_id?: string | null;
          contracted_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          delivery_window_end?: string;
          delivery_window_start?: string;
          description?: string;
          destination_address?: string;
          destination_city?: string;
          destination_lat?: number;
          destination_lng?: number;
          destination_location?: never;
          destination_place_id?: string | null;
          destination_state?: string;
          double_trailer?: boolean | null;
          id?: string;
          loading_minutes?: number | null;
          notes?: string | null;
          origin_address?: string;
          origin_city?: string;
          origin_lat?: number;
          origin_lng?: number;
          origin_location?: never;
          origin_place_id?: string | null;
          origin_state?: string;
          pickup_window_end?: string;
          pickup_window_start?: string;
          proposed_price_cents?: number;
          published_at?: string | null;
          shipper_company_id?: string;
          special_requirements?: Database['public']['Enums']['special_requirement'][];
          status?: Database['public']['Enums']['load_status'];
          truck_type?: Database['public']['Enums']['truck_type'] | null;
          unit_type?: Database['public']['Enums']['unit_type'];
          unloading_minutes?: number | null;
          updated_at?: string;
          volume_m3?: number | null;
          weight_kg?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'loads_accepted_offer_fkey';
            columns: ['accepted_offer_id'];
            isOneToOne: false;
            referencedRelation: 'offers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'loads_axle_configuration_fkey';
            columns: ['axle_configuration'];
            isOneToOne: false;
            referencedRelation: 'axle_configurations';
            referencedColumns: ['code'];
          },
          {
            foreignKeyName: 'loads_carrier_company_id_fkey';
            columns: ['carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'loads_carrier_company_id_fkey';
            columns: ['carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'loads_shipper_company_id_fkey';
            columns: ['shipper_company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'loads_shipper_company_id_fkey';
            columns: ['shipper_company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
        ];
      };
      location_consents: {
        Row: {
          accepted_at: string;
          id: string;
          platform: string;
          policy_version: string;
          revoked_at: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          accepted_at?: string;
          id?: string;
          platform: string;
          policy_version: string;
          revoked_at?: string | null;
          user_id: string;
        };
        Update: {
          accepted_at?: string;
          id?: string;
          platform?: string;
          policy_version?: string;
          revoked_at?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'location_consents_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      logistics_margin_approvals: {
        Row: {
          amount_cents: number;
          client_price_cents: number;
          created_at: string;
          decided_at: string | null;
          decided_by: string | null;
          decision_note: string | null;
          id: string;
          load_id: string;
          margin_cents: number;
          min_margin_cents: number;
          offer_id: string;
          requested_by: string;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          amount_cents: number;
          client_price_cents: number;
          created_at?: string;
          decided_at?: string | null;
          decided_by?: string | null;
          decision_note?: string | null;
          id?: string;
          load_id: string;
          margin_cents: number;
          min_margin_cents: number;
          offer_id: string;
          requested_by: string;
          status?: string;
        };
        Update: {
          amount_cents?: number;
          client_price_cents?: number;
          created_at?: string;
          decided_at?: string | null;
          decided_by?: string | null;
          decision_note?: string | null;
          id?: string;
          load_id?: string;
          margin_cents?: number;
          min_margin_cents?: number;
          offer_id?: string;
          requested_by?: string;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'logistics_margin_approvals_load_id_fkey';
            columns: ['load_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_load_times';
            referencedColumns: ['load_id'];
          },
          {
            foreignKeyName: 'logistics_margin_approvals_load_id_fkey';
            columns: ['load_id'];
            isOneToOne: false;
            referencedRelation: 'loads';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'logistics_margin_approvals_offer_id_fkey';
            columns: ['offer_id'];
            isOneToOne: false;
            referencedRelation: 'offers';
            referencedColumns: ['id'];
          },
        ];
      };
      logistics_margin_policy: {
        Row: {
          min_margin_cents: number;
          singleton: boolean;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          min_margin_cents?: number;
          singleton?: boolean;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          min_margin_cents?: number;
          singleton?: boolean;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [];
      };
      logistics_permission_keys: {
        Row: {
          description: string;
          perm: string;
          tab: string;
        };
        ComputedFields: never;
        Insert: {
          description: string;
          perm: string;
          tab: string;
        };
        Update: {
          description?: string;
          perm?: string;
          tab?: string;
        };
        Relationships: [];
      };
      logistics_permissions: {
        Row: {
          granted_at: string;
          granted_by: string | null;
          perm: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          granted_at?: string;
          granted_by?: string | null;
          perm: string;
          user_id: string;
        };
        Update: {
          granted_at?: string;
          granted_by?: string | null;
          perm?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'logistics_permissions_perm_fkey';
            columns: ['perm'];
            isOneToOne: false;
            referencedRelation: 'logistics_permission_keys';
            referencedColumns: ['perm'];
          },
          {
            foreignKeyName: 'logistics_permissions_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'logistics_staff';
            referencedColumns: ['user_id'];
          },
        ];
      };
      logistics_staff: {
        Row: {
          active: boolean;
          created_at: string;
          deactivated_at: string | null;
          deactivated_by: string | null;
          invitation_id: string | null;
          invited_by: string | null;
          min_margin_cents: number | null;
          rate_change_limit_cents: number;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          active?: boolean;
          created_at?: string;
          deactivated_at?: string | null;
          deactivated_by?: string | null;
          invitation_id?: string | null;
          invited_by?: string | null;
          min_margin_cents?: number | null;
          rate_change_limit_cents?: number;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          active?: boolean;
          created_at?: string;
          deactivated_at?: string | null;
          deactivated_by?: string | null;
          invitation_id?: string | null;
          invited_by?: string | null;
          min_margin_cents?: number | null;
          rate_change_limit_cents?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'logistics_staff_invitation_id_fkey';
            columns: ['invitation_id'];
            isOneToOne: false;
            referencedRelation: 'invitations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'logistics_staff_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: true;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      message_reads: {
        Row: {
          conversation_id: string;
          last_read_at: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          conversation_id: string;
          last_read_at: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          conversation_id?: string;
          last_read_at?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'message_reads_conversation_id_fkey';
            columns: ['conversation_id'];
            isOneToOne: false;
            referencedRelation: 'conversations';
            referencedColumns: ['id'];
          },
        ];
      };
      messages: {
        Row: {
          attachments: NonNullable<Json>;
          body: string | null;
          client_message_id: string | null;
          conversation_id: string;
          created_at: string;
          id: string;
          sender_id: string | null;
          sender_role: Database['public']['Enums']['user_role'];
        };
        ComputedFields: never;
        Insert: {
          attachments?: NonNullable<Json>;
          body?: string | null;
          client_message_id?: string | null;
          conversation_id: string;
          created_at?: string;
          id?: string;
          sender_id?: string | null;
          sender_role: Database['public']['Enums']['user_role'];
        };
        Update: {
          attachments?: NonNullable<Json>;
          body?: string | null;
          client_message_id?: string | null;
          conversation_id?: string;
          created_at?: string;
          id?: string;
          sender_id?: string | null;
          sender_role?: Database['public']['Enums']['user_role'];
        };
        Relationships: [
          {
            foreignKeyName: 'messages_conversation_id_fkey';
            columns: ['conversation_id'];
            isOneToOne: false;
            referencedRelation: 'conversations';
            referencedColumns: ['id'];
          },
        ];
      };
      negotiations: {
        Row: {
          business_unit_id: string;
          carrier_company_id: string;
          created_at: string;
          created_by: string | null;
          id: string;
          load_changed_at: string | null;
          load_id: string;
          shipper_company_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          business_unit_id: string;
          carrier_company_id: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          load_changed_at?: string | null;
          load_id: string;
          shipper_company_id: string;
          updated_at?: string;
        };
        Update: {
          business_unit_id?: string;
          carrier_company_id?: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          load_changed_at?: string | null;
          load_id?: string;
          shipper_company_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'negotiations_business_unit_fkey';
            columns: ['carrier_company_id', 'business_unit_id'];
            isOneToOne: false;
            referencedRelation: 'business_units';
            referencedColumns: ['company_id', 'id'];
          },
          {
            foreignKeyName: 'negotiations_carrier_company_id_fkey';
            columns: ['carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'negotiations_carrier_company_id_fkey';
            columns: ['carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'negotiations_load_fkey';
            columns: ['load_id', 'shipper_company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_load_times';
            referencedColumns: ['load_id', 'shipper_company_id'];
          },
          {
            foreignKeyName: 'negotiations_load_fkey';
            columns: ['load_id', 'shipper_company_id'];
            isOneToOne: false;
            referencedRelation: 'loads';
            referencedColumns: ['id', 'shipper_company_id'];
          },
        ];
      };
      notifications: {
        Row: {
          created_at: string;
          data: NonNullable<Json>;
          dispatch_attempts: number;
          dispatch_error: string | null;
          dispatch_retry_at: string | null;
          dispatched_at: string | null;
          email_state: string | null;
          id: string;
          push_state: string | null;
          read_at: string | null;
          type: Database['public']['Enums']['notification_type'];
          user_id: string;
          web_push_state: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          data?: NonNullable<Json>;
          dispatch_attempts?: number;
          dispatch_error?: string | null;
          dispatch_retry_at?: string | null;
          dispatched_at?: string | null;
          email_state?: string | null;
          id?: string;
          push_state?: string | null;
          read_at?: string | null;
          type: Database['public']['Enums']['notification_type'];
          user_id: string;
          web_push_state?: string | null;
        };
        Update: {
          created_at?: string;
          data?: NonNullable<Json>;
          dispatch_attempts?: number;
          dispatch_error?: string | null;
          dispatch_retry_at?: string | null;
          dispatched_at?: string | null;
          email_state?: string | null;
          id?: string;
          push_state?: string | null;
          read_at?: string | null;
          type?: Database['public']['Enums']['notification_type'];
          user_id?: string;
          web_push_state?: string | null;
        };
        Relationships: [];
      };
      offers: {
        Row: {
          amount_cents: number;
          carrier_company_id: string;
          conditions: string | null;
          created_at: string;
          created_by: string | null;
          id: string;
          load_id: string;
          negotiation_id: string;
          parent_offer_id: string | null;
          responded_at: string | null;
          responded_by: string | null;
          shipper_company_id: string;
          side: Database['public']['Enums']['offer_side'];
          status: Database['public']['Enums']['offer_status'];
          status_reason: string | null;
          vehicle_id: string | null;
          apply_offer_acceptance: string | null;
        };
        ComputedFields: 'apply_offer_acceptance';
        Insert: {
          amount_cents: number;
          carrier_company_id: string;
          conditions?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          load_id: string;
          negotiation_id: string;
          parent_offer_id?: string | null;
          responded_at?: string | null;
          responded_by?: string | null;
          shipper_company_id: string;
          side: Database['public']['Enums']['offer_side'];
          status?: Database['public']['Enums']['offer_status'];
          status_reason?: string | null;
          vehicle_id?: string | null;
        };
        Update: {
          amount_cents?: number;
          carrier_company_id?: string;
          conditions?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          load_id?: string;
          negotiation_id?: string;
          parent_offer_id?: string | null;
          responded_at?: string | null;
          responded_by?: string | null;
          shipper_company_id?: string;
          side?: Database['public']['Enums']['offer_side'];
          status?: Database['public']['Enums']['offer_status'];
          status_reason?: string | null;
          vehicle_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'offers_negotiation_fkey';
            columns: ['negotiation_id', 'load_id', 'shipper_company_id', 'carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'negotiations';
            referencedColumns: ['id', 'load_id', 'shipper_company_id', 'carrier_company_id'];
          },
          {
            foreignKeyName: 'offers_parent_offer_id_fkey';
            columns: ['parent_offer_id'];
            isOneToOne: false;
            referencedRelation: 'offers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'offers_vehicle_fkey';
            columns: ['carrier_company_id', 'vehicle_id'];
            isOneToOne: false;
            referencedRelation: 'vehicles';
            referencedColumns: ['company_id', 'id'];
          },
        ];
      };
      operator_invitations: {
        Row: {
          accepted_at: string | null;
          accepted_by: string | null;
          code_hash: string;
          company_id: string;
          created_at: string;
          created_by: string | null;
          email: string;
          expires_at: string;
          id: string;
          operator_id: string;
          revoked_at: string | null;
        };
        ComputedFields: never;
        Insert: {
          accepted_at?: string | null;
          accepted_by?: string | null;
          code_hash: string;
          company_id: string;
          created_at?: string;
          created_by?: string | null;
          email: string;
          expires_at: string;
          id?: string;
          operator_id: string;
          revoked_at?: string | null;
        };
        Update: {
          accepted_at?: string | null;
          accepted_by?: string | null;
          code_hash?: string;
          company_id?: string;
          created_at?: string;
          created_by?: string | null;
          email?: string;
          expires_at?: string;
          id?: string;
          operator_id?: string;
          revoked_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'operator_invitations_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'operator_invitations_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'operator_invitations_operator_fkey';
            columns: ['company_id', 'operator_id'];
            isOneToOne: false;
            referencedRelation: 'operators';
            referencedColumns: ['company_id', 'id'];
          },
        ];
      };
      operator_provisioning_tickets: {
        Row: {
          email: string;
          expires_at: string;
          nonce_hash: string;
        };
        ComputedFields: never;
        Insert: {
          email: string;
          expires_at: string;
          nonce_hash: string;
        };
        Update: {
          email?: string;
          expires_at?: string;
          nonce_hash?: string;
        };
        Relationships: [];
      };
      operators: {
        Row: {
          archived_at: string | null;
          business_unit_id: string;
          company_id: string;
          created_at: string;
          email: string | null;
          full_name: string;
          id: string;
          license_expires_on: string | null;
          license_number: string | null;
          license_type: Database['public']['Enums']['license_type'] | null;
          phone: string | null;
          profile_id: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          archived_at?: string | null;
          business_unit_id: string;
          company_id: string;
          created_at?: string;
          email?: string | null;
          full_name: string;
          id?: string;
          license_expires_on?: string | null;
          license_number?: string | null;
          license_type?: Database['public']['Enums']['license_type'] | null;
          phone?: string | null;
          profile_id?: string | null;
          updated_at?: string;
        };
        Update: {
          archived_at?: string | null;
          business_unit_id?: string;
          company_id?: string;
          created_at?: string;
          email?: string | null;
          full_name?: string;
          id?: string;
          license_expires_on?: string | null;
          license_number?: string | null;
          license_type?: Database['public']['Enums']['license_type'] | null;
          phone?: string | null;
          profile_id?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'operators_business_unit_fkey';
            columns: ['company_id', 'business_unit_id'];
            isOneToOne: false;
            referencedRelation: 'business_units';
            referencedColumns: ['company_id', 'id'];
          },
          {
            foreignKeyName: 'operators_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'operators_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'operators_profile_id_fkey';
            columns: ['profile_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      pipeline_clients: {
        Row: {
          company: string | null;
          created_at: string;
          email: string;
          id: string;
          is_active: boolean;
          name: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          company?: string | null;
          created_at?: string;
          email: string;
          id?: string;
          is_active?: boolean;
          name: string;
          user_id: string;
        };
        Update: {
          company?: string | null;
          created_at?: string;
          email?: string;
          id?: string;
          is_active?: boolean;
          name?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      pipeline_job_results: {
        Row: {
          agent: string;
          created_at: string;
          request_id: string;
          response: NonNullable<Json>;
          result_key: string;
        };
        ComputedFields: never;
        Insert: {
          agent: string;
          created_at?: string;
          request_id: string;
          response: NonNullable<Json>;
          result_key: string;
        };
        Update: {
          agent?: string;
          created_at?: string;
          request_id?: string;
          response?: NonNullable<Json>;
          result_key?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'pipeline_job_results_request_id_fkey';
            columns: ['request_id'];
            isOneToOne: false;
            referencedRelation: 'pipeline_requests';
            referencedColumns: ['id'];
          },
        ];
      };
      pipeline_requests: {
        Row: {
          branch_name: string | null;
          client_summary: string | null;
          created_at: string;
          description: string;
          error_message: string | null;
          fix_iterations: number;
          id: string;
          max_iterations: number;
          merged_at: string | null;
          plan: Json | null;
          pr_number: number | null;
          pr_url: string | null;
          preview_url: string | null;
          priority: string;
          review_score: number | null;
          status: Database['public']['Enums']['pipeline_status'];
          submitted_by: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          branch_name?: string | null;
          client_summary?: string | null;
          created_at?: string;
          description: string;
          error_message?: string | null;
          fix_iterations?: number;
          id?: string;
          max_iterations?: number;
          merged_at?: string | null;
          plan?: Json | null;
          pr_number?: number | null;
          pr_url?: string | null;
          preview_url?: string | null;
          priority?: string;
          review_score?: number | null;
          status?: Database['public']['Enums']['pipeline_status'];
          submitted_by: string;
          updated_at?: string;
        };
        Update: {
          branch_name?: string | null;
          client_summary?: string | null;
          created_at?: string;
          description?: string;
          error_message?: string | null;
          fix_iterations?: number;
          id?: string;
          max_iterations?: number;
          merged_at?: string | null;
          plan?: Json | null;
          pr_number?: number | null;
          pr_url?: string | null;
          preview_url?: string | null;
          priority?: string;
          review_score?: number | null;
          status?: Database['public']['Enums']['pipeline_status'];
          submitted_by?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      pipeline_steps: {
        Row: {
          action: string;
          agent: string;
          created_at: string;
          detail: string | null;
          id: string;
          request_id: string;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          agent: string;
          created_at?: string;
          detail?: string | null;
          id?: string;
          request_id: string;
        };
        Update: {
          action?: string;
          agent?: string;
          created_at?: string;
          detail?: string | null;
          id?: string;
          request_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'pipeline_steps_request_id_fkey';
            columns: ['request_id'];
            isOneToOne: false;
            referencedRelation: 'pipeline_requests';
            referencedColumns: ['id'];
          },
        ];
      };
      platform_settings: {
        Row: {
          description: string | null;
          key: string;
          updated_at: string;
          updated_by: string | null;
          value: NonNullable<Json>;
        };
        ComputedFields: never;
        Insert: {
          description?: string | null;
          key: string;
          updated_at?: string;
          updated_by?: string | null;
          value: NonNullable<Json>;
        };
        Update: {
          description?: string | null;
          key?: string;
          updated_at?: string;
          updated_by?: string | null;
          value?: NonNullable<Json>;
        };
        Relationships: [];
      };
      product_events: {
        Row: {
          company_id: string | null;
          id: string;
          load_id: string | null;
          name: Database['public']['Enums']['product_event_name'];
          occurred_at: string;
          properties: NonNullable<Json>;
          user_id: string | null;
          user_role: Database['public']['Enums']['user_role'] | null;
        };
        ComputedFields: never;
        Insert: {
          company_id?: string | null;
          id?: string;
          load_id?: string | null;
          name: Database['public']['Enums']['product_event_name'];
          occurred_at?: string;
          properties?: NonNullable<Json>;
          user_id?: string | null;
          user_role?: Database['public']['Enums']['user_role'] | null;
        };
        Update: {
          company_id?: string | null;
          id?: string;
          load_id?: string | null;
          name?: Database['public']['Enums']['product_event_name'];
          occurred_at?: string;
          properties?: NonNullable<Json>;
          user_id?: string | null;
          user_role?: Database['public']['Enums']['user_role'] | null;
        };
        Relationships: [
          {
            foreignKeyName: 'product_events_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'product_events_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'product_events_load_id_fkey';
            columns: ['load_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_load_times';
            referencedColumns: ['load_id'];
          },
          {
            foreignKeyName: 'product_events_load_id_fkey';
            columns: ['load_id'];
            isOneToOne: false;
            referencedRelation: 'loads';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'product_events_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      profiles: {
        Row: {
          company_id: string | null;
          created_at: string;
          full_name: string | null;
          id: string;
          phone: string | null;
          phone_verified_at: string | null;
          role: Database['public']['Enums']['user_role'];
          role_before_logistics: Database['public']['Enums']['user_role'] | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          company_id?: string | null;
          created_at?: string;
          full_name?: string | null;
          id: string;
          phone?: string | null;
          phone_verified_at?: string | null;
          role: Database['public']['Enums']['user_role'];
          role_before_logistics?: Database['public']['Enums']['user_role'] | null;
          updated_at?: string;
        };
        Update: {
          company_id?: string | null;
          created_at?: string;
          full_name?: string | null;
          id?: string;
          phone?: string | null;
          phone_verified_at?: string | null;
          role?: Database['public']['Enums']['user_role'];
          role_before_logistics?: Database['public']['Enums']['user_role'] | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'profiles_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'profiles_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
        ];
      };
      provider_approval_events: {
        Row: {
          carrier_company_id: string;
          decided_at: string;
          decided_by: string | null;
          id: string;
          notes: string | null;
          shipper_company_id: string;
          status: Database['public']['Enums']['provider_status'];
        };
        ComputedFields: never;
        Insert: {
          carrier_company_id: string;
          decided_at?: string;
          decided_by?: string | null;
          id?: string;
          notes?: string | null;
          shipper_company_id: string;
          status: Database['public']['Enums']['provider_status'];
        };
        Update: {
          carrier_company_id?: string;
          decided_at?: string;
          decided_by?: string | null;
          id?: string;
          notes?: string | null;
          shipper_company_id?: string;
          status?: Database['public']['Enums']['provider_status'];
        };
        Relationships: [
          {
            foreignKeyName: 'provider_approval_events_pair_fkey';
            columns: ['shipper_company_id', 'carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'provider_approvals';
            referencedColumns: ['shipper_company_id', 'carrier_company_id'];
          },
        ];
      };
      provider_approvals: {
        Row: {
          carrier_company_id: string;
          created_at: string;
          decided_at: string;
          decided_by: string | null;
          notes: string | null;
          shipper_company_id: string;
          status: Database['public']['Enums']['provider_status'];
        };
        ComputedFields: never;
        Insert: {
          carrier_company_id: string;
          created_at?: string;
          decided_at?: string;
          decided_by?: string | null;
          notes?: string | null;
          shipper_company_id: string;
          status: Database['public']['Enums']['provider_status'];
        };
        Update: {
          carrier_company_id?: string;
          created_at?: string;
          decided_at?: string;
          decided_by?: string | null;
          notes?: string | null;
          shipper_company_id?: string;
          status?: Database['public']['Enums']['provider_status'];
        };
        Relationships: [
          {
            foreignKeyName: 'provider_approvals_carrier_company_id_fkey';
            columns: ['carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'provider_approvals_carrier_company_id_fkey';
            columns: ['carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'provider_approvals_shipper_company_id_fkey';
            columns: ['shipper_company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'provider_approvals_shipper_company_id_fkey';
            columns: ['shipper_company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
        ];
      };
      push_tokens: {
        Row: {
          created_at: string;
          id: string;
          last_seen_at: string;
          platform: Database['public']['Enums']['push_platform'];
          token: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          last_seen_at?: string;
          platform: Database['public']['Enums']['push_platform'];
          token: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          last_seen_at?: string;
          platform?: Database['public']['Enums']['push_platform'];
          token?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      rate_limit_counters: {
        Row: {
          bucket: string;
          hits: number;
          subject: string;
          window_start: string;
        };
        ComputedFields: never;
        Insert: {
          bucket: string;
          hits: number;
          subject: string;
          window_start: string;
        };
        Update: {
          bucket?: string;
          hits?: number;
          subject?: string;
          window_start?: string;
        };
        Relationships: [];
      };
      road_corridor_segments: {
        Row: {
          corridor_id: string;
          id: string;
          segment_id: string;
          seq: number;
        };
        ComputedFields: never;
        Insert: {
          corridor_id: string;
          id?: string;
          segment_id: string;
          seq: number;
        };
        Update: {
          corridor_id?: string;
          id?: string;
          segment_id?: string;
          seq?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'road_corridor_segments_corridor_id_fkey';
            columns: ['corridor_id'];
            isOneToOne: false;
            referencedRelation: 'road_corridors';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'road_corridor_segments_segment_id_fkey';
            columns: ['segment_id'];
            isOneToOne: false;
            referencedRelation: 'road_segments';
            referencedColumns: ['id'];
          },
        ];
      };
      road_corridors: {
        Row: {
          archived_at: string | null;
          bidirectional: boolean;
          code: string;
          created_at: string;
          destination_city: string;
          destination_lat: number;
          destination_lng: number;
          destination_radius_km: number;
          destination_state: string;
          id: string;
          name: string;
          origin_city: string;
          origin_lat: number;
          origin_lng: number;
          origin_radius_km: number;
          origin_state: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          archived_at?: string | null;
          bidirectional?: boolean;
          code: string;
          created_at?: string;
          destination_city: string;
          destination_lat: number;
          destination_lng: number;
          destination_radius_km?: number;
          destination_state: string;
          id?: string;
          name: string;
          origin_city: string;
          origin_lat: number;
          origin_lng: number;
          origin_radius_km?: number;
          origin_state: string;
          updated_at?: string;
        };
        Update: {
          archived_at?: string | null;
          bidirectional?: boolean;
          code?: string;
          created_at?: string;
          destination_city?: string;
          destination_lat?: number;
          destination_lng?: number;
          destination_radius_km?: number;
          destination_state?: string;
          id?: string;
          name?: string;
          origin_city?: string;
          origin_lat?: number;
          origin_lng?: number;
          origin_radius_km?: number;
          origin_state?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      road_segment_risks: {
        Row: {
          archived_at: string | null;
          created_at: string;
          data_status: Database['public']['Enums']['road_data_status'];
          description: string;
          from_hour: number;
          id: string;
          level: Database['public']['Enums']['road_risk_level'];
          observed_on: string;
          segment_id: string;
          source: string;
          source_url: string | null;
          to_hour: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          archived_at?: string | null;
          created_at?: string;
          data_status?: Database['public']['Enums']['road_data_status'];
          description: string;
          from_hour: number;
          id?: string;
          level: Database['public']['Enums']['road_risk_level'];
          observed_on: string;
          segment_id: string;
          source: string;
          source_url?: string | null;
          to_hour: number;
          updated_at?: string;
        };
        Update: {
          archived_at?: string | null;
          created_at?: string;
          data_status?: Database['public']['Enums']['road_data_status'];
          description?: string;
          from_hour?: number;
          id?: string;
          level?: Database['public']['Enums']['road_risk_level'];
          observed_on?: string;
          segment_id?: string;
          source?: string;
          source_url?: string | null;
          to_hour?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'road_segment_risks_segment_id_fkey';
            columns: ['segment_id'];
            isOneToOne: false;
            referencedRelation: 'road_segments';
            referencedColumns: ['id'];
          },
        ];
      };
      road_segment_tolls: {
        Row: {
          amount_cents: number | null;
          created_at: string;
          data_status: Database['public']['Enums']['road_data_status'];
          id: string;
          segment_id: string;
          source: string;
          source_url: string | null;
          updated_at: string;
          valid_from: string;
          vehicle_class: Database['public']['Enums']['toll_vehicle_class'];
        };
        ComputedFields: never;
        Insert: {
          amount_cents?: number | null;
          created_at?: string;
          data_status?: Database['public']['Enums']['road_data_status'];
          id?: string;
          segment_id: string;
          source: string;
          source_url?: string | null;
          updated_at?: string;
          valid_from: string;
          vehicle_class: Database['public']['Enums']['toll_vehicle_class'];
        };
        Update: {
          amount_cents?: number | null;
          created_at?: string;
          data_status?: Database['public']['Enums']['road_data_status'];
          id?: string;
          segment_id?: string;
          source?: string;
          source_url?: string | null;
          updated_at?: string;
          valid_from?: string;
          vehicle_class?: Database['public']['Enums']['toll_vehicle_class'];
        };
        Relationships: [
          {
            foreignKeyName: 'road_segment_tolls_segment_id_fkey';
            columns: ['segment_id'];
            isOneToOne: false;
            referencedRelation: 'road_segments';
            referencedColumns: ['id'];
          },
        ];
      };
      road_segments: {
        Row: {
          archived_at: string | null;
          code: string;
          created_at: string;
          data_status: Database['public']['Enums']['road_data_status'];
          distance_km: number;
          from_city: string;
          from_lat: number;
          from_lng: number;
          from_state: string;
          highway: string | null;
          id: string;
          is_toll: boolean;
          name: string;
          notes: string | null;
          source: string;
          source_date: string;
          source_url: string | null;
          to_city: string;
          to_lat: number;
          to_lng: number;
          to_state: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          archived_at?: string | null;
          code: string;
          created_at?: string;
          data_status?: Database['public']['Enums']['road_data_status'];
          distance_km: number;
          from_city: string;
          from_lat: number;
          from_lng: number;
          from_state: string;
          highway?: string | null;
          id?: string;
          is_toll?: boolean;
          name: string;
          notes?: string | null;
          source: string;
          source_date: string;
          source_url?: string | null;
          to_city: string;
          to_lat: number;
          to_lng: number;
          to_state: string;
          updated_at?: string;
        };
        Update: {
          archived_at?: string | null;
          code?: string;
          created_at?: string;
          data_status?: Database['public']['Enums']['road_data_status'];
          distance_km?: number;
          from_city?: string;
          from_lat?: number;
          from_lng?: number;
          from_state?: string;
          highway?: string | null;
          id?: string;
          is_toll?: boolean;
          name?: string;
          notes?: string | null;
          source?: string;
          source_date?: string;
          source_url?: string | null;
          to_city?: string;
          to_lat?: number;
          to_lng?: number;
          to_state?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      route_distance_cache: {
        Row: {
          destination_lat: number;
          destination_lng: number;
          distance_km: number;
          duration_minutes: number;
          fetched_at: string;
          origin_lat: number;
          origin_lng: number;
        };
        ComputedFields: never;
        Insert: {
          destination_lat: number;
          destination_lng: number;
          distance_km: number;
          duration_minutes: number;
          fetched_at?: string;
          origin_lat: number;
          origin_lng: number;
        };
        Update: {
          destination_lat?: number;
          destination_lng?: number;
          distance_km?: number;
          duration_minutes?: number;
          fetched_at?: string;
          origin_lat?: number;
          origin_lng?: number;
        };
        Relationships: [];
      };
      route_path_cache: {
        Row: {
          cache_key: string;
          distance_m: number | null;
          fetched_at: string;
          polyline: string;
          provider: string;
          tolls_cents: number | null;
        };
        ComputedFields: never;
        Insert: {
          cache_key: string;
          distance_m?: number | null;
          fetched_at?: string;
          polyline: string;
          provider: string;
          tolls_cents?: number | null;
        };
        Update: {
          cache_key?: string;
          distance_m?: number | null;
          fetched_at?: string;
          polyline?: string;
          provider?: string;
          tolls_cents?: number | null;
        };
        Relationships: [];
      };
      sat_list_imports: {
        Row: {
          error: string | null;
          finished_at: string | null;
          id: string;
          list: string;
          list_date: string | null;
          row_count: number;
          skipped_count: number;
          started_at: string;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          error?: string | null;
          finished_at?: string | null;
          id?: string;
          list: string;
          list_date?: string | null;
          row_count?: number;
          skipped_count?: number;
          started_at?: string;
          status?: string;
        };
        Update: {
          error?: string | null;
          finished_at?: string | null;
          id?: string;
          list?: string;
          list_date?: string | null;
          row_count?: number;
          skipped_count?: number;
          started_at?: string;
          status?: string;
        };
        Relationships: [];
      };
      sat_listed_taxpayers: {
        Row: {
          import_id: string;
          list: string;
          published_on: string | null;
          rfc: string;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          import_id: string;
          list: string;
          published_on?: string | null;
          rfc: string;
          status: string;
        };
        Update: {
          import_id?: string;
          list?: string;
          published_on?: string | null;
          rfc?: string;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'sat_listed_taxpayers_import_id_fkey';
            columns: ['import_id'];
            isOneToOne: false;
            referencedRelation: 'sat_list_imports';
            referencedColumns: ['id'];
          },
        ];
      };
      share_links: {
        Row: {
          company_id: string;
          created_at: string;
          created_by: string | null;
          expires_at: string;
          id: string;
          kind: Database['public']['Enums']['share_link_kind'];
          last_viewed_at: string | null;
          load_id: string | null;
          operator_id: string | null;
          revoked_at: string | null;
          token_hash: string;
          trip_id: string | null;
          view_count: number;
        };
        ComputedFields: never;
        Insert: {
          company_id: string;
          created_at?: string;
          created_by?: string | null;
          expires_at: string;
          id?: string;
          kind: Database['public']['Enums']['share_link_kind'];
          last_viewed_at?: string | null;
          load_id?: string | null;
          operator_id?: string | null;
          revoked_at?: string | null;
          token_hash: string;
          trip_id?: string | null;
          view_count?: number;
        };
        Update: {
          company_id?: string;
          created_at?: string;
          created_by?: string | null;
          expires_at?: string;
          id?: string;
          kind?: Database['public']['Enums']['share_link_kind'];
          last_viewed_at?: string | null;
          load_id?: string | null;
          operator_id?: string | null;
          revoked_at?: string | null;
          token_hash?: string;
          trip_id?: string | null;
          view_count?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'share_links_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'share_links_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'share_links_load_id_fkey';
            columns: ['load_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_load_times';
            referencedColumns: ['load_id'];
          },
          {
            foreignKeyName: 'share_links_load_id_fkey';
            columns: ['load_id'];
            isOneToOne: false;
            referencedRelation: 'loads';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'share_links_operator_id_fkey';
            columns: ['operator_id'];
            isOneToOne: false;
            referencedRelation: 'operators';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'share_links_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['previous_trip_id'];
          },
          {
            foreignKeyName: 'share_links_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['trip_id'];
          },
          {
            foreignKeyName: 'share_links_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'trips';
            referencedColumns: ['id'];
          },
        ];
      };
      subscription_plans: {
        Row: {
          active: boolean;
          amount_cents: number | null;
          audience: Database['public']['Enums']['subscription_audience'];
          billing_interval: string;
          code: string;
          created_at: string;
          currency: string;
          description: string | null;
          id: string;
          name: string;
          sort_order: number;
          stripe_price_id: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          active?: boolean;
          amount_cents?: number | null;
          audience: Database['public']['Enums']['subscription_audience'];
          billing_interval?: string;
          code: string;
          created_at?: string;
          currency?: string;
          description?: string | null;
          id?: string;
          name: string;
          sort_order?: number;
          stripe_price_id?: string | null;
          updated_at?: string;
        };
        Update: {
          active?: boolean;
          amount_cents?: number | null;
          audience?: Database['public']['Enums']['subscription_audience'];
          billing_interval?: string;
          code?: string;
          created_at?: string;
          currency?: string;
          description?: string | null;
          id?: string;
          name?: string;
          sort_order?: number;
          stripe_price_id?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      terms_acceptances: {
        Row: {
          accepted_at: string;
          id: string;
          ip: unknown;
          terms_version: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          accepted_at?: string;
          id?: string;
          ip?: unknown;
          terms_version: string;
          user_id: string;
        };
        Update: {
          accepted_at?: string;
          id?: string;
          ip?: unknown;
          terms_version?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'terms_acceptances_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      trip_backhaul_checks: {
        Row: {
          available_from: string | null;
          checked_at: string;
          load_count: number;
          notified_at: string | null;
          source: string;
          trip_id: string;
          vehicle_id: string;
        };
        ComputedFields: never;
        Insert: {
          available_from?: string | null;
          checked_at?: string;
          load_count: number;
          notified_at?: string | null;
          source: string;
          trip_id: string;
          vehicle_id: string;
        };
        Update: {
          available_from?: string | null;
          checked_at?: string;
          load_count?: number;
          notified_at?: string | null;
          source?: string;
          trip_id?: string;
          vehicle_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'trip_backhaul_checks_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: true;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['previous_trip_id'];
          },
          {
            foreignKeyName: 'trip_backhaul_checks_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: true;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['trip_id'];
          },
          {
            foreignKeyName: 'trip_backhaul_checks_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: true;
            referencedRelation: 'trips';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trip_backhaul_checks_vehicle_id_fkey';
            columns: ['vehicle_id'];
            isOneToOne: false;
            referencedRelation: 'vehicles';
            referencedColumns: ['id'];
          },
        ];
      };
      trip_coverage_confirmations: {
        Row: {
          company_document_id: string | null;
          confirmed_at: string;
          confirmed_by: string | null;
          declared_value_cents: number | null;
          id: string;
          trip_document_id: string | null;
          trip_id: string;
        };
        ComputedFields: never;
        Insert: {
          company_document_id?: string | null;
          confirmed_at?: string;
          confirmed_by?: string | null;
          declared_value_cents?: number | null;
          id?: string;
          trip_document_id?: string | null;
          trip_id: string;
        };
        Update: {
          company_document_id?: string | null;
          confirmed_at?: string;
          confirmed_by?: string | null;
          declared_value_cents?: number | null;
          id?: string;
          trip_document_id?: string | null;
          trip_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'trip_coverage_confirmations_company_document_id_fkey';
            columns: ['company_document_id'];
            isOneToOne: false;
            referencedRelation: 'documents';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trip_coverage_confirmations_trip_document_id_fkey';
            columns: ['trip_document_id'];
            isOneToOne: false;
            referencedRelation: 'trip_documents';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trip_coverage_confirmations_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: true;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['previous_trip_id'];
          },
          {
            foreignKeyName: 'trip_coverage_confirmations_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: true;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['trip_id'];
          },
          {
            foreignKeyName: 'trip_coverage_confirmations_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: true;
            referencedRelation: 'trips';
            referencedColumns: ['id'];
          },
        ];
      };
      trip_document_requirements: {
        Row: {
          blocks_departure: boolean;
          is_required: boolean;
          kind: Database['public']['Enums']['trip_document_kind'];
          shareable_with_carrier: boolean;
          sort_order: number;
          stage: Database['public']['Enums']['trip_document_stage'];
          updated_at: string;
          uploader_sides: Database['public']['Enums']['offer_side'][];
        };
        ComputedFields: never;
        Insert: {
          blocks_departure?: boolean;
          is_required?: boolean;
          kind: Database['public']['Enums']['trip_document_kind'];
          shareable_with_carrier?: boolean;
          sort_order?: number;
          stage: Database['public']['Enums']['trip_document_stage'];
          updated_at?: string;
          uploader_sides: Database['public']['Enums']['offer_side'][];
        };
        Update: {
          blocks_departure?: boolean;
          is_required?: boolean;
          kind?: Database['public']['Enums']['trip_document_kind'];
          shareable_with_carrier?: boolean;
          sort_order?: number;
          stage?: Database['public']['Enums']['trip_document_stage'];
          updated_at?: string;
          uploader_sides?: Database['public']['Enums']['offer_side'][];
        };
        Relationships: [];
      };
      trip_documents: {
        Row: {
          created_at: string;
          file_name: string;
          id: string;
          kind: Database['public']['Enums']['trip_document_kind'];
          mime_type: string | null;
          size_bytes: number | null;
          storage_path: string;
          trip_id: string;
          uploaded_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          file_name: string;
          id?: string;
          kind: Database['public']['Enums']['trip_document_kind'];
          mime_type?: string | null;
          size_bytes?: number | null;
          storage_path: string;
          trip_id: string;
          uploaded_by?: string | null;
        };
        Update: {
          created_at?: string;
          file_name?: string;
          id?: string;
          kind?: Database['public']['Enums']['trip_document_kind'];
          mime_type?: string | null;
          size_bytes?: number | null;
          storage_path?: string;
          trip_id?: string;
          uploaded_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'trip_documents_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['previous_trip_id'];
          },
          {
            foreignKeyName: 'trip_documents_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['trip_id'];
          },
          {
            foreignKeyName: 'trip_documents_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'trips';
            referencedColumns: ['id'];
          },
        ];
      };
      trip_events: {
        Row: {
          accuracy_m: number | null;
          actor_id: string | null;
          actor_role: Database['public']['Enums']['user_role'] | null;
          client_event_id: string | null;
          estimated_unload_end_at: string | null;
          event_type: Database['public']['Enums']['trip_event_type'];
          from_status: Database['public']['Enums']['trip_status'] | null;
          id: string;
          incident_id: string | null;
          latitude: number | null;
          location: unknown;
          longitude: number | null;
          notes: string | null;
          occurred_at: string;
          received_by_name: string | null;
          recorded_at: string;
          to_status: Database['public']['Enums']['trip_status'] | null;
          trip_id: string;
        };
        ComputedFields: never;
        Insert: {
          accuracy_m?: number | null;
          actor_id?: string | null;
          actor_role?: Database['public']['Enums']['user_role'] | null;
          client_event_id?: string | null;
          estimated_unload_end_at?: string | null;
          event_type: Database['public']['Enums']['trip_event_type'];
          from_status?: Database['public']['Enums']['trip_status'] | null;
          id?: string;
          incident_id?: string | null;
          latitude?: number | null;
          location?: never;
          longitude?: number | null;
          notes?: string | null;
          occurred_at: string;
          received_by_name?: string | null;
          recorded_at?: string;
          to_status?: Database['public']['Enums']['trip_status'] | null;
          trip_id: string;
        };
        Update: {
          accuracy_m?: number | null;
          actor_id?: string | null;
          actor_role?: Database['public']['Enums']['user_role'] | null;
          client_event_id?: string | null;
          estimated_unload_end_at?: string | null;
          event_type?: Database['public']['Enums']['trip_event_type'];
          from_status?: Database['public']['Enums']['trip_status'] | null;
          id?: string;
          incident_id?: string | null;
          latitude?: number | null;
          location?: never;
          longitude?: number | null;
          notes?: string | null;
          occurred_at?: string;
          received_by_name?: string | null;
          recorded_at?: string;
          to_status?: Database['public']['Enums']['trip_status'] | null;
          trip_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'trip_events_incident_fkey';
            columns: ['incident_id', 'trip_id'];
            isOneToOne: false;
            referencedRelation: 'incidents';
            referencedColumns: ['id', 'trip_id'];
          },
          {
            foreignKeyName: 'trip_events_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['previous_trip_id'];
          },
          {
            foreignKeyName: 'trip_events_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['trip_id'];
          },
          {
            foreignKeyName: 'trip_events_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'trips';
            referencedColumns: ['id'];
          },
        ];
      };
      trip_evidence: {
        Row: {
          captured_at: string;
          created_at: string;
          device_captured_at: string | null;
          id: string;
          incident_id: string | null;
          latitude: number | null;
          location: unknown;
          longitude: number | null;
          mime_type: string | null;
          sha256: string;
          size_bytes: number | null;
          stage: Database['public']['Enums']['evidence_stage'];
          storage_path: string;
          trip_id: string;
          uploaded_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          captured_at: string;
          created_at?: string;
          device_captured_at?: string | null;
          id?: string;
          incident_id?: string | null;
          latitude?: number | null;
          location?: never;
          longitude?: number | null;
          mime_type?: string | null;
          sha256: string;
          size_bytes?: number | null;
          stage: Database['public']['Enums']['evidence_stage'];
          storage_path: string;
          trip_id: string;
          uploaded_by?: string | null;
        };
        Update: {
          captured_at?: string;
          created_at?: string;
          device_captured_at?: string | null;
          id?: string;
          incident_id?: string | null;
          latitude?: number | null;
          location?: never;
          longitude?: number | null;
          mime_type?: string | null;
          sha256?: string;
          size_bytes?: number | null;
          stage?: Database['public']['Enums']['evidence_stage'];
          storage_path?: string;
          trip_id?: string;
          uploaded_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'trip_evidence_incident_fkey';
            columns: ['incident_id', 'trip_id'];
            isOneToOne: false;
            referencedRelation: 'incidents';
            referencedColumns: ['id', 'trip_id'];
          },
          {
            foreignKeyName: 'trip_evidence_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['previous_trip_id'];
          },
          {
            foreignKeyName: 'trip_evidence_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['trip_id'];
          },
          {
            foreignKeyName: 'trip_evidence_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'trips';
            referencedColumns: ['id'];
          },
        ];
      };
      trip_evidence_requirements: {
        Row: {
          id: string;
          min_photos: number;
          stage: Database['public']['Enums']['evidence_stage'];
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          id?: string;
          min_photos: number;
          stage: Database['public']['Enums']['evidence_stage'];
          updated_at?: string;
        };
        Update: {
          id?: string;
          min_photos?: number;
          stage?: Database['public']['Enums']['evidence_stage'];
          updated_at?: string;
        };
        Relationships: [];
      };
      trip_expenses: {
        Row: {
          amount_cents: number;
          carrier_company_id: string;
          category: string;
          created_at: string;
          created_by: string | null;
          id: string;
          note: string | null;
          trip_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          amount_cents: number;
          carrier_company_id: string;
          category: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          note?: string | null;
          trip_id: string;
          updated_at?: string;
        };
        Update: {
          amount_cents?: number;
          carrier_company_id?: string;
          category?: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          note?: string | null;
          trip_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'trip_expenses_carrier_company_id_fkey';
            columns: ['carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trip_expenses_carrier_company_id_fkey';
            columns: ['carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'trip_expenses_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trip_expenses_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['previous_trip_id'];
          },
          {
            foreignKeyName: 'trip_expenses_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['trip_id'];
          },
          {
            foreignKeyName: 'trip_expenses_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'trips';
            referencedColumns: ['id'];
          },
        ];
      };
      trip_locations: {
        Row: {
          accuracy_m: number | null;
          heading_deg: number | null;
          id: number;
          latitude: number;
          location: unknown;
          longitude: number;
          received_at: string;
          recorded_at: string;
          speed_mps: number | null;
          trip_id: string;
        };
        ComputedFields: never;
        Insert: {
          accuracy_m?: number | null;
          heading_deg?: number | null;
          id?: never;
          latitude: number;
          location?: never;
          longitude: number;
          received_at?: string;
          recorded_at: string;
          speed_mps?: number | null;
          trip_id: string;
        };
        Update: {
          accuracy_m?: number | null;
          heading_deg?: number | null;
          id?: never;
          latitude?: number;
          location?: never;
          longitude?: number;
          received_at?: string;
          recorded_at?: string;
          speed_mps?: number | null;
          trip_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'trip_locations_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['previous_trip_id'];
          },
          {
            foreignKeyName: 'trip_locations_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['trip_id'];
          },
          {
            foreignKeyName: 'trip_locations_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'trips';
            referencedColumns: ['id'];
          },
        ];
      };
      trip_ratings: {
        Row: {
          carrier_company_id: string;
          comment: string | null;
          coordinator_id: string | null;
          created_at: string;
          id: string;
          operator_id: string | null;
          rater_id: string | null;
          shipper_company_id: string;
          stars: number;
          subject: Database['public']['Enums']['rating_subject'];
          trip_id: string;
        };
        ComputedFields: never;
        Insert: {
          carrier_company_id: string;
          comment?: string | null;
          coordinator_id?: string | null;
          created_at?: string;
          id?: string;
          operator_id?: string | null;
          rater_id?: string | null;
          shipper_company_id: string;
          stars: number;
          subject: Database['public']['Enums']['rating_subject'];
          trip_id: string;
        };
        Update: {
          carrier_company_id?: string;
          comment?: string | null;
          coordinator_id?: string | null;
          created_at?: string;
          id?: string;
          operator_id?: string | null;
          rater_id?: string | null;
          shipper_company_id?: string;
          stars?: number;
          subject?: Database['public']['Enums']['rating_subject'];
          trip_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'trip_ratings_carrier_company_id_fkey';
            columns: ['carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trip_ratings_carrier_company_id_fkey';
            columns: ['carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'trip_ratings_coordinator_id_fkey';
            columns: ['coordinator_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trip_ratings_operator_id_fkey';
            columns: ['operator_id'];
            isOneToOne: false;
            referencedRelation: 'operators';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trip_ratings_rater_id_fkey';
            columns: ['rater_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trip_ratings_shipper_company_id_fkey';
            columns: ['shipper_company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trip_ratings_shipper_company_id_fkey';
            columns: ['shipper_company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'trip_ratings_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['previous_trip_id'];
          },
          {
            foreignKeyName: 'trip_ratings_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['trip_id'];
          },
          {
            foreignKeyName: 'trip_ratings_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'trips';
            referencedColumns: ['id'];
          },
        ];
      };
      trip_route_deviations: {
        Row: {
          created_at: string;
          end_reason: string | null;
          ended_at: string | null;
          id: string;
          last_distance_m: number;
          last_lat: number;
          last_lng: number;
          last_recorded_at: string;
          max_distance_m: number;
          path_source: string;
          started_at: string;
          threshold_m: number;
          trip_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          end_reason?: string | null;
          ended_at?: string | null;
          id?: string;
          last_distance_m: number;
          last_lat: number;
          last_lng: number;
          last_recorded_at: string;
          max_distance_m: number;
          path_source: string;
          started_at: string;
          threshold_m: number;
          trip_id: string;
        };
        Update: {
          created_at?: string;
          end_reason?: string | null;
          ended_at?: string | null;
          id?: string;
          last_distance_m?: number;
          last_lat?: number;
          last_lng?: number;
          last_recorded_at?: string;
          max_distance_m?: number;
          path_source?: string;
          started_at?: string;
          threshold_m?: number;
          trip_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'trip_route_deviations_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['previous_trip_id'];
          },
          {
            foreignKeyName: 'trip_route_deviations_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['trip_id'];
          },
          {
            foreignKeyName: 'trip_route_deviations_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'trips';
            referencedColumns: ['id'];
          },
        ];
      };
      trip_route_watch: {
        Row: {
          deviation_id: string | null;
          in_since: string | null;
          in_streak: number;
          last_recorded_at: string | null;
          out_max_m: number;
          out_since: string | null;
          out_streak: number;
          trip_id: string;
        };
        ComputedFields: never;
        Insert: {
          deviation_id?: string | null;
          in_since?: string | null;
          in_streak?: number;
          last_recorded_at?: string | null;
          out_max_m?: number;
          out_since?: string | null;
          out_streak?: number;
          trip_id: string;
        };
        Update: {
          deviation_id?: string | null;
          in_since?: string | null;
          in_streak?: number;
          last_recorded_at?: string | null;
          out_max_m?: number;
          out_since?: string | null;
          out_streak?: number;
          trip_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'trip_route_watch_deviation_id_fkey';
            columns: ['deviation_id'];
            isOneToOne: false;
            referencedRelation: 'trip_route_deviations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trip_route_watch_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: true;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['previous_trip_id'];
          },
          {
            foreignKeyName: 'trip_route_watch_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: true;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['trip_id'];
          },
          {
            foreignKeyName: 'trip_route_watch_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: true;
            referencedRelation: 'trips';
            referencedColumns: ['id'];
          },
        ];
      };
      trip_routes: {
        Row: {
          acknowledged_at: string | null;
          acknowledged_by: string | null;
          assigned_at: string;
          catalog_corridor_id: string | null;
          corridor_code: string;
          corridor_id: string;
          corridor_name: string;
          distance_km: number | null;
          path: unknown;
          path_drawn_at: string | null;
          path_polyline: string | null;
          path_provider: string | null;
          path_requested_at: string | null;
          path_source: string | null;
          path_tolls_at: string | null;
          path_tolls_cents: number | null;
          path_truck: Json | null;
          reversed: boolean;
          segments: NonNullable<Json>;
          toll_class: Database['public']['Enums']['toll_vehicle_class'];
          tolls_cents: number;
          tolls_missing: boolean;
          trip_id: string;
        };
        ComputedFields: never;
        Insert: {
          acknowledged_at?: string | null;
          acknowledged_by?: string | null;
          assigned_at?: string;
          catalog_corridor_id?: string | null;
          corridor_code: string;
          corridor_id: string;
          corridor_name: string;
          distance_km?: number | null;
          path?: unknown;
          path_drawn_at?: string | null;
          path_polyline?: string | null;
          path_provider?: string | null;
          path_requested_at?: string | null;
          path_source?: string | null;
          path_tolls_at?: string | null;
          path_tolls_cents?: number | null;
          path_truck?: Json | null;
          reversed: boolean;
          segments: NonNullable<Json>;
          toll_class: Database['public']['Enums']['toll_vehicle_class'];
          tolls_cents: number;
          tolls_missing: boolean;
          trip_id: string;
        };
        Update: {
          acknowledged_at?: string | null;
          acknowledged_by?: string | null;
          assigned_at?: string;
          catalog_corridor_id?: string | null;
          corridor_code?: string;
          corridor_id?: string;
          corridor_name?: string;
          distance_km?: number | null;
          path?: unknown;
          path_drawn_at?: string | null;
          path_polyline?: string | null;
          path_provider?: string | null;
          path_requested_at?: string | null;
          path_source?: string | null;
          path_tolls_at?: string | null;
          path_tolls_cents?: number | null;
          path_truck?: Json | null;
          reversed?: boolean;
          segments?: NonNullable<Json>;
          toll_class?: Database['public']['Enums']['toll_vehicle_class'];
          tolls_cents?: number;
          tolls_missing?: boolean;
          trip_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'trip_routes_catalog_corridor_id_fkey';
            columns: ['catalog_corridor_id'];
            isOneToOne: false;
            referencedRelation: 'road_corridors';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trip_routes_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: true;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['previous_trip_id'];
          },
          {
            foreignKeyName: 'trip_routes_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: true;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['trip_id'];
          },
          {
            foreignKeyName: 'trip_routes_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: true;
            referencedRelation: 'trips';
            referencedColumns: ['id'];
          },
        ];
      };
      trip_settlement_lines: {
        Row: {
          amount_cents: number;
          created_at: string;
          id: string;
          kind: string;
          label: string;
          settlement_id: string;
          sort_order: number;
        };
        ComputedFields: never;
        Insert: {
          amount_cents: number;
          created_at?: string;
          id?: string;
          kind: string;
          label: string;
          settlement_id: string;
          sort_order?: number;
        };
        Update: {
          amount_cents?: number;
          created_at?: string;
          id?: string;
          kind?: string;
          label?: string;
          settlement_id?: string;
          sort_order?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'trip_settlement_lines_settlement_id_fkey';
            columns: ['settlement_id'];
            isOneToOne: false;
            referencedRelation: 'trip_settlements';
            referencedColumns: ['id'];
          },
        ];
      };
      trip_settlements: {
        Row: {
          carrier_company_id: string;
          created_at: string;
          expenses_cents: number;
          id: string;
          income_cents: number;
          issued_at: string | null;
          issued_by: string | null;
          operator_pay_cents: number;
          paid_at: string | null;
          paid_by: string | null;
          status: string;
          trip_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          carrier_company_id: string;
          created_at?: string;
          expenses_cents?: number;
          id?: string;
          income_cents?: number;
          issued_at?: string | null;
          issued_by?: string | null;
          operator_pay_cents?: number;
          paid_at?: string | null;
          paid_by?: string | null;
          status?: string;
          trip_id: string;
          updated_at?: string;
        };
        Update: {
          carrier_company_id?: string;
          created_at?: string;
          expenses_cents?: number;
          id?: string;
          income_cents?: number;
          issued_at?: string | null;
          issued_by?: string | null;
          operator_pay_cents?: number;
          paid_at?: string | null;
          paid_by?: string | null;
          status?: string;
          trip_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'trip_settlements_carrier_company_id_fkey';
            columns: ['carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trip_settlements_carrier_company_id_fkey';
            columns: ['carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'trip_settlements_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: true;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['previous_trip_id'];
          },
          {
            foreignKeyName: 'trip_settlements_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: true;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['trip_id'];
          },
          {
            foreignKeyName: 'trip_settlements_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: true;
            referencedRelation: 'trips';
            referencedColumns: ['id'];
          },
        ];
      };
      trip_stop_dwells: {
        Row: {
          arrived_at: string | null;
          carrier_company_id: string;
          excluded: boolean | null;
          handling_finished_at: string | null;
          handling_minutes: number | null;
          handling_started_at: string | null;
          hour_band: string | null;
          shipper_company_id: string;
          site_lat: number;
          site_lng: number;
          stop: Database['public']['Enums']['trip_stop'];
          trip_id: string;
          updated_at: string;
          wait_minutes: number | null;
        };
        ComputedFields: never;
        Insert: {
          arrived_at?: string | null;
          carrier_company_id: string;
          excluded?: never;
          handling_finished_at?: string | null;
          handling_minutes?: never;
          handling_started_at?: string | null;
          hour_band?: never;
          shipper_company_id: string;
          site_lat: number;
          site_lng: number;
          stop: Database['public']['Enums']['trip_stop'];
          trip_id: string;
          updated_at?: string;
          wait_minutes?: never;
        };
        Update: {
          arrived_at?: string | null;
          carrier_company_id?: string;
          excluded?: never;
          handling_finished_at?: string | null;
          handling_minutes?: never;
          handling_started_at?: string | null;
          hour_band?: never;
          shipper_company_id?: string;
          site_lat?: number;
          site_lng?: number;
          stop?: Database['public']['Enums']['trip_stop'];
          trip_id?: string;
          updated_at?: string;
          wait_minutes?: never;
        };
        Relationships: [
          {
            foreignKeyName: 'trip_stop_dwells_carrier_company_id_fkey';
            columns: ['carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trip_stop_dwells_carrier_company_id_fkey';
            columns: ['carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'trip_stop_dwells_shipper_company_id_fkey';
            columns: ['shipper_company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trip_stop_dwells_shipper_company_id_fkey';
            columns: ['shipper_company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'trip_stop_dwells_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['previous_trip_id'];
          },
          {
            foreignKeyName: 'trip_stop_dwells_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['trip_id'];
          },
          {
            foreignKeyName: 'trip_stop_dwells_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'trips';
            referencedColumns: ['id'];
          },
        ];
      };
      trips: {
        Row: {
          assigned_at: string | null;
          business_unit_id: string;
          cancellation_reason: string | null;
          cancellation_reason_code: Database['public']['Enums']['trip_cancellation_reason'] | null;
          cancelled_at: string | null;
          cancelled_by_side: Database['public']['Enums']['trip_cancellation_side'] | null;
          carrier_company_id: string;
          closed_at: string | null;
          coverage_confirmation_required: boolean;
          created_at: string;
          delivered_at: string | null;
          estimated_unload_end_at: string | null;
          id: string;
          load_id: string;
          offer_id: string;
          operator_id: string | null;
          shipper_company_id: string;
          started_at: string | null;
          status: Database['public']['Enums']['trip_status'];
          updated_at: string;
          vehicle_id: string | null;
          freight_ledger_create: undefined | null;
          sync_trip_document_shares: number | null;
          trip_shareable_documents: {
            document_id: string;
            owner_id: string;
            owner_type: Database['public']['Enums']['document_owner_type'];
          } | null;
        };
        ComputedFields:
          'freight_ledger_create' | 'sync_trip_document_shares' | 'trip_shareable_documents';
        Insert: {
          assigned_at?: string | null;
          business_unit_id: string;
          cancellation_reason?: string | null;
          cancellation_reason_code?: Database['public']['Enums']['trip_cancellation_reason'] | null;
          cancelled_at?: string | null;
          cancelled_by_side?: Database['public']['Enums']['trip_cancellation_side'] | null;
          carrier_company_id: string;
          closed_at?: string | null;
          coverage_confirmation_required?: boolean;
          created_at?: string;
          delivered_at?: string | null;
          estimated_unload_end_at?: string | null;
          id?: string;
          load_id: string;
          offer_id: string;
          operator_id?: string | null;
          shipper_company_id: string;
          started_at?: string | null;
          status?: Database['public']['Enums']['trip_status'];
          updated_at?: string;
          vehicle_id?: string | null;
        };
        Update: {
          assigned_at?: string | null;
          business_unit_id?: string;
          cancellation_reason?: string | null;
          cancellation_reason_code?: Database['public']['Enums']['trip_cancellation_reason'] | null;
          cancelled_at?: string | null;
          cancelled_by_side?: Database['public']['Enums']['trip_cancellation_side'] | null;
          carrier_company_id?: string;
          closed_at?: string | null;
          coverage_confirmation_required?: boolean;
          created_at?: string;
          delivered_at?: string | null;
          estimated_unload_end_at?: string | null;
          id?: string;
          load_id?: string;
          offer_id?: string;
          operator_id?: string | null;
          shipper_company_id?: string;
          started_at?: string | null;
          status?: Database['public']['Enums']['trip_status'];
          updated_at?: string;
          vehicle_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'trips_business_unit_fkey';
            columns: ['carrier_company_id', 'business_unit_id'];
            isOneToOne: false;
            referencedRelation: 'business_units';
            referencedColumns: ['company_id', 'id'];
          },
          {
            foreignKeyName: 'trips_carrier_company_id_fkey';
            columns: ['carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trips_carrier_company_id_fkey';
            columns: ['carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'trips_load_id_fkey';
            columns: ['load_id'];
            isOneToOne: true;
            referencedRelation: 'kpi_load_times';
            referencedColumns: ['load_id'];
          },
          {
            foreignKeyName: 'trips_load_id_fkey';
            columns: ['load_id'];
            isOneToOne: true;
            referencedRelation: 'loads';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trips_offer_id_fkey';
            columns: ['offer_id'];
            isOneToOne: true;
            referencedRelation: 'offers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trips_operator_fkey';
            columns: ['carrier_company_id', 'operator_id'];
            isOneToOne: false;
            referencedRelation: 'operators';
            referencedColumns: ['company_id', 'id'];
          },
          {
            foreignKeyName: 'trips_shipper_company_id_fkey';
            columns: ['shipper_company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trips_shipper_company_id_fkey';
            columns: ['shipper_company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'trips_vehicle_fkey';
            columns: ['carrier_company_id', 'vehicle_id'];
            isOneToOne: false;
            referencedRelation: 'vehicles';
            referencedColumns: ['company_id', 'id'];
          },
        ];
      };
      vehicle_availability: {
        Row: {
          archived_at: string | null;
          available_from: string;
          city: string;
          company_id: string;
          created_at: string;
          created_by: string | null;
          ended_by_trip_id: string | null;
          id: string;
          location: unknown;
          restored_by_trip_id: string | null;
          restored_from_id: string | null;
          source: Database['public']['Enums']['availability_source'];
          state: string;
          vehicle_id: string;
        };
        ComputedFields: never;
        Insert: {
          archived_at?: string | null;
          available_from: string;
          city: string;
          company_id: string;
          created_at?: string;
          created_by?: string | null;
          ended_by_trip_id?: string | null;
          id?: string;
          location: unknown;
          restored_by_trip_id?: string | null;
          restored_from_id?: string | null;
          source?: Database['public']['Enums']['availability_source'];
          state: string;
          vehicle_id: string;
        };
        Update: {
          archived_at?: string | null;
          available_from?: string;
          city?: string;
          company_id?: string;
          created_at?: string;
          created_by?: string | null;
          ended_by_trip_id?: string | null;
          id?: string;
          location?: unknown;
          restored_by_trip_id?: string | null;
          restored_from_id?: string | null;
          source?: Database['public']['Enums']['availability_source'];
          state?: string;
          vehicle_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'vehicle_availability_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'vehicle_availability_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'vehicle_availability_vehicle_fkey';
            columns: ['company_id', 'vehicle_id'];
            isOneToOne: false;
            referencedRelation: 'vehicles';
            referencedColumns: ['company_id', 'id'];
          },
        ];
      };
      vehicle_release_tasks: {
        Row: {
          business_unit_id: string;
          company_id: string;
          created_at: string;
          id: string;
          last_known_at: string | null;
          last_known_location: unknown;
          notes: string | null;
          released_at: string | null;
          released_availability_id: string | null;
          released_available_from: string | null;
          released_by: string | null;
          released_city: string | null;
          released_location: unknown;
          released_state: string | null;
          status: Database['public']['Enums']['release_task_status'];
          trip_id: string;
          vehicle_id: string;
        };
        ComputedFields: never;
        Insert: {
          business_unit_id: string;
          company_id: string;
          created_at?: string;
          id?: string;
          last_known_at?: string | null;
          last_known_location?: unknown;
          notes?: string | null;
          released_at?: string | null;
          released_availability_id?: string | null;
          released_available_from?: string | null;
          released_by?: string | null;
          released_city?: string | null;
          released_location?: unknown;
          released_state?: string | null;
          status?: Database['public']['Enums']['release_task_status'];
          trip_id: string;
          vehicle_id: string;
        };
        Update: {
          business_unit_id?: string;
          company_id?: string;
          created_at?: string;
          id?: string;
          last_known_at?: string | null;
          last_known_location?: unknown;
          notes?: string | null;
          released_at?: string | null;
          released_availability_id?: string | null;
          released_available_from?: string | null;
          released_by?: string | null;
          released_city?: string | null;
          released_location?: unknown;
          released_state?: string | null;
          status?: Database['public']['Enums']['release_task_status'];
          trip_id?: string;
          vehicle_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'vehicle_release_tasks_business_unit_fkey';
            columns: ['company_id', 'business_unit_id'];
            isOneToOne: false;
            referencedRelation: 'business_units';
            referencedColumns: ['company_id', 'id'];
          },
          {
            foreignKeyName: 'vehicle_release_tasks_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: true;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['previous_trip_id'];
          },
          {
            foreignKeyName: 'vehicle_release_tasks_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: true;
            referencedRelation: 'kpi_trip_metrics';
            referencedColumns: ['trip_id'];
          },
          {
            foreignKeyName: 'vehicle_release_tasks_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: true;
            referencedRelation: 'trips';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'vehicle_release_tasks_vehicle_fkey';
            columns: ['company_id', 'vehicle_id'];
            isOneToOne: false;
            referencedRelation: 'vehicles';
            referencedColumns: ['company_id', 'id'];
          },
        ];
      };
      vehicles: {
        Row: {
          archived_at: string | null;
          axle_configuration: string | null;
          axle_count: number | null;
          body_length_ft: number | null;
          body_type: Database['public']['Enums']['unit_type'] | null;
          business_unit_id: string;
          capacity_kg: number | null;
          capacity_m3: number | null;
          company_id: string;
          created_at: string;
          current_operator_id: string | null;
          double_trailer: boolean | null;
          features: Database['public']['Enums']['special_requirement'][];
          fleet_number: string | null;
          has_camera: boolean | null;
          has_gps: boolean | null;
          height_cm: number | null;
          id: string;
          kind: Database['public']['Enums']['vehicle_kind'];
          length_cm: number | null;
          max_gross_kg: number | null;
          model_year: number | null;
          plate: string;
          tare_kg: number | null;
          truck_type: Database['public']['Enums']['truck_type'] | null;
          unit_type: Database['public']['Enums']['unit_type'] | null;
          updated_at: string;
          width_cm: number | null;
        };
        ComputedFields: never;
        Insert: {
          archived_at?: string | null;
          axle_configuration?: string | null;
          axle_count?: number | null;
          body_length_ft?: number | null;
          body_type?: Database['public']['Enums']['unit_type'] | null;
          business_unit_id: string;
          capacity_kg?: number | null;
          capacity_m3?: number | null;
          company_id: string;
          created_at?: string;
          current_operator_id?: string | null;
          double_trailer?: boolean | null;
          features?: Database['public']['Enums']['special_requirement'][];
          fleet_number?: string | null;
          has_camera?: boolean | null;
          has_gps?: boolean | null;
          height_cm?: number | null;
          id?: string;
          kind: Database['public']['Enums']['vehicle_kind'];
          length_cm?: number | null;
          max_gross_kg?: number | null;
          model_year?: number | null;
          plate: string;
          tare_kg?: number | null;
          truck_type?: Database['public']['Enums']['truck_type'] | null;
          unit_type?: Database['public']['Enums']['unit_type'] | null;
          updated_at?: string;
          width_cm?: number | null;
        };
        Update: {
          archived_at?: string | null;
          axle_configuration?: string | null;
          axle_count?: number | null;
          body_length_ft?: number | null;
          body_type?: Database['public']['Enums']['unit_type'] | null;
          business_unit_id?: string;
          capacity_kg?: number | null;
          capacity_m3?: number | null;
          company_id?: string;
          created_at?: string;
          current_operator_id?: string | null;
          double_trailer?: boolean | null;
          features?: Database['public']['Enums']['special_requirement'][];
          fleet_number?: string | null;
          has_camera?: boolean | null;
          has_gps?: boolean | null;
          height_cm?: number | null;
          id?: string;
          kind?: Database['public']['Enums']['vehicle_kind'];
          length_cm?: number | null;
          max_gross_kg?: number | null;
          model_year?: number | null;
          plate?: string;
          tare_kg?: number | null;
          truck_type?: Database['public']['Enums']['truck_type'] | null;
          unit_type?: Database['public']['Enums']['unit_type'] | null;
          updated_at?: string;
          width_cm?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: 'vehicles_axle_configuration_fkey';
            columns: ['axle_configuration'];
            isOneToOne: false;
            referencedRelation: 'axle_configurations';
            referencedColumns: ['code'];
          },
          {
            foreignKeyName: 'vehicles_business_unit_fkey';
            columns: ['company_id', 'business_unit_id'];
            isOneToOne: false;
            referencedRelation: 'business_units';
            referencedColumns: ['company_id', 'id'];
          },
          {
            foreignKeyName: 'vehicles_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'vehicles_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'vehicles_current_operator_fkey';
            columns: ['company_id', 'current_operator_id'];
            isOneToOne: false;
            referencedRelation: 'operators';
            referencedColumns: ['company_id', 'id'];
          },
        ];
      };
      verification_reviews: {
        Row: {
          company_id: string;
          created_at: string;
          document_id: string | null;
          id: string;
          notes: string | null;
          previous_status: Database['public']['Enums']['verification_status'];
          requirement_name: string | null;
          reviewer_id: string | null;
          reviewer_role: Database['public']['Enums']['user_role'] | null;
          source: Database['public']['Enums']['document_review_source'];
          status: Database['public']['Enums']['verification_status'];
          subject: string;
        };
        ComputedFields: never;
        Insert: {
          company_id: string;
          created_at?: string;
          document_id?: string | null;
          id?: string;
          notes?: string | null;
          previous_status: Database['public']['Enums']['verification_status'];
          requirement_name?: string | null;
          reviewer_id?: string | null;
          reviewer_role?: Database['public']['Enums']['user_role'] | null;
          source?: Database['public']['Enums']['document_review_source'];
          status: Database['public']['Enums']['verification_status'];
          subject: string;
        };
        Update: {
          company_id?: string;
          created_at?: string;
          document_id?: string | null;
          id?: string;
          notes?: string | null;
          previous_status?: Database['public']['Enums']['verification_status'];
          requirement_name?: string | null;
          reviewer_id?: string | null;
          reviewer_role?: Database['public']['Enums']['user_role'] | null;
          source?: Database['public']['Enums']['document_review_source'];
          status?: Database['public']['Enums']['verification_status'];
          subject?: string;
        };
        Relationships: [];
      };
      web_push_subscriptions: {
        Row: {
          auth_secret: string;
          created_at: string;
          endpoint: string;
          id: string;
          last_seen_at: string;
          p256dh: string;
          session_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          auth_secret: string;
          created_at?: string;
          endpoint: string;
          id?: string;
          last_seen_at?: string;
          p256dh: string;
          session_id: string;
          user_id: string;
        };
        Update: {
          auth_secret?: string;
          created_at?: string;
          endpoint?: string;
          id?: string;
          last_seen_at?: string;
          p256dh?: string;
          session_id?: string;
          user_id?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      kpi_carrier_onboarding: {
        Row: {
          approved_at: string | null;
          company_id: string | null;
          legal_name: string | null;
          minutes_to_approval: number | null;
          registered_at: string | null;
          status: Database['public']['Enums']['verification_status'] | null;
        };
        ComputedFields: never;
        Relationships: [];
      };
      kpi_load_times: {
        Row: {
          contracted_at: string | null;
          first_offer_at: string | null;
          load_id: string | null;
          minutes_to_contract: number | null;
          minutes_to_first_offer: number | null;
          published_at: string | null;
          shipper_company_id: string | null;
          status: Database['public']['Enums']['load_status'] | null;
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: 'loads_shipper_company_id_fkey';
            columns: ['shipper_company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'loads_shipper_company_id_fkey';
            columns: ['shipper_company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
        ];
      };
      kpi_pilot_summary: {
        Row: {
          avg_abs_unload_error_minutes: number | null;
          avg_avoided_empty_km: number | null;
          avg_empty_km: number | null;
          loads_published: number | null;
          median_minutes_to_carrier_approval: number | null;
          median_minutes_to_contract: number | null;
          median_minutes_to_first_offer: number | null;
          offers_total: number | null;
          return_trips: number | null;
          total_avoided_empty_km: number | null;
          trips_closed: number | null;
          trips_total: number | null;
          unload_estimates_measured: number | null;
        };
        ComputedFields: never;
        Relationships: [];
      };
      kpi_trip_metrics: {
        Row: {
          avoided_empty_km: number | null;
          carrier_company_id: string | null;
          created_at: string | null;
          empty_km: number | null;
          is_return_trip: boolean | null;
          load_id: string | null;
          previous_trip_id: string | null;
          shipper_company_id: string | null;
          status: Database['public']['Enums']['trip_status'] | null;
          trip_id: string | null;
          unload_estimate_error_minutes: number | null;
          unload_estimated_end_at: string | null;
          unload_finished_at: string | null;
          vehicle_id: string | null;
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: 'trips_carrier_company_id_fkey';
            columns: ['carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trips_carrier_company_id_fkey';
            columns: ['carrier_company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'trips_load_id_fkey';
            columns: ['load_id'];
            isOneToOne: true;
            referencedRelation: 'kpi_load_times';
            referencedColumns: ['load_id'];
          },
          {
            foreignKeyName: 'trips_load_id_fkey';
            columns: ['load_id'];
            isOneToOne: true;
            referencedRelation: 'loads';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trips_shipper_company_id_fkey';
            columns: ['shipper_company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trips_shipper_company_id_fkey';
            columns: ['shipper_company_id'];
            isOneToOne: false;
            referencedRelation: 'kpi_carrier_onboarding';
            referencedColumns: ['company_id'];
          },
          {
            foreignKeyName: 'trips_vehicle_fkey';
            columns: ['carrier_company_id', 'vehicle_id'];
            isOneToOne: false;
            referencedRelation: 'vehicles';
            referencedColumns: ['company_id', 'id'];
          },
        ];
      };
    };
    Functions: {
      accept_client_employee_invitation: { Args: { p_token: string }; Returns: string };
      accept_company_invitation: { Args: { p_token: string }; Returns: string };
      accept_coordinator_invitation: { Args: { p_token: string }; Returns: string };
      accept_logistics_employee_invitation: { Args: { p_token: string }; Returns: string };
      accept_offer: { Args: { p_offer_id: string }; Returns: string };
      accept_terms: { Args: { p_ip?: unknown; p_terms_version: string }; Returns: string };
      account_phone_status: {
        Args: Record<PropertyKey, never>;
        Returns: {
          phone: string;
          required: boolean;
          verified: boolean;
        }[];
      };
      acknowledge_trip_route: {
        Args: { p_path_drawn_at?: string; p_trip_id: string };
        Returns: string;
      };
      add_sat_list_rows_service: { Args: { p_import_id: string; p_rows: Json }; Returns: number };
      add_trip_document: {
        Args: {
          p_file_name: string;
          p_kind: Database['public']['Enums']['trip_document_kind'];
          p_storage_path: string;
          p_trip_id: string;
        };
        Returns: string;
      };
      add_trip_evidence: {
        Args: {
          p_captured_at: string;
          p_incident_client_event_id?: string;
          p_incident_id?: string;
          p_latitude?: number;
          p_longitude?: number;
          p_sha256: string;
          p_stage: Database['public']['Enums']['evidence_stage'];
          p_storage_path: string;
          p_trip_id: string;
        };
        Returns: string;
      };
      admin_accept_offer: { Args: { p_offer_id: string }; Returns: string };
      admin_approve_quick_pay: {
        Args: { p_confirm_over_limit?: boolean; p_trip_id: string };
        Returns: Json;
      };
      admin_brokered_loads: {
        Args: Record<PropertyKey, never>;
        Returns: {
          agreed_price_cents: number;
          carrier_price_cents: number;
          client_price_cents: number;
          destination_city: string;
          load_id: string;
          load_status: Database['public']['Enums']['load_status'];
          origin_city: string;
          pending_offers: number;
          pickup_window_end: string;
          pickup_window_start: string;
          quote_status: Database['public']['Enums']['brokered_quote_status'];
          reopened_at: string;
          requested_at: string;
          revision: number;
          shipper_company_id: string;
          shipper_name: string;
          target_price_cents: number;
        }[];
      };
      admin_company_commission_bps: { Args: { p_company_id: string }; Returns: number };
      admin_company_sat_listings: {
        Args: { p_company_id: string };
        Returns: {
          imported_at: string;
          list: string;
          list_date: string;
          listed: boolean;
          published_on: string;
          status: string;
        }[];
      };
      admin_create_offer: {
        Args: {
          p_accept?: boolean;
          p_amount_cents: number;
          p_carrier_company_id: string;
          p_conditions?: string;
          p_load_id: string;
          p_published_at?: string;
          p_vehicle_id?: string;
        };
        Returns: string;
      };
      admin_freight_ledger: {
        Args: Record<PropertyKey, never>;
        Returns: {
          carrier_company_id: string;
          carrier_due_on: string;
          carrier_invoice_blocker: string;
          carrier_name: string;
          carrier_net_cents: number;
          carrier_paid_cents: number;
          carrier_status: Database['public']['Enums']['freight_carrier_status'];
          client_amount_cents: number;
          client_due_on: string;
          client_paid_cents: number;
          client_status: Database['public']['Enums']['freight_client_status'];
          client_terms_days: number;
          commission_bps: number;
          commission_cents: number;
          delivered_at: string;
          destination_city: string;
          ledger_id: string;
          load_id: string;
          margin_cents: number;
          needs_review: boolean;
          origin_city: string;
          payments: Json;
          quick_pay_approved_at: string;
          quick_pay_fee_bps: number;
          quick_pay_fee_cents: number;
          quick_pay_rejected_at: string;
          quick_pay_rejection_reason: string;
          quick_pay_requested_at: string;
          review_note: string;
          shipper_company_id: string;
          shipper_name: string;
          trip_created_at: string;
          trip_id: string;
          trip_status: Database['public']['Enums']['trip_status'];
        }[];
      };
      admin_list_users: {
        Args: { p_limit?: number; p_offset?: number; p_search?: string };
        Returns: {
          company_id: string;
          company_legal_name: string;
          company_rfc: string;
          company_status: Database['public']['Enums']['verification_status'];
          company_type: Database['public']['Enums']['company_type'];
          created_at: string;
          email: string;
          full_name: string;
          id: string;
          last_sign_in_at: string;
          role: Database['public']['Enums']['user_role'];
          total_count: number;
        }[];
      };
      admin_quick_pay_exposure: {
        Args: Record<PropertyKey, never>;
        Returns: {
          exposure_cents: number;
          fee_bps: number;
          limit_cents: number;
        }[];
      };
      admin_quote_brokered_load: {
        Args: {
          p_carrier_price_cents: number;
          p_client_price_cents: number;
          p_load_id: string;
          p_revision?: number;
        };
        Returns: undefined;
      };
      admin_record_freight_payment: {
        Args: {
          p_amount_cents: number;
          p_direction: Database['public']['Enums']['freight_payment_direction'];
          p_note?: string;
          p_paid_on: string;
          p_spei_reference: string;
          p_trip_id: string;
        };
        Returns: string;
      };
      admin_reject_quick_pay: { Args: { p_reason: string; p_trip_id: string }; Returns: undefined };
      admin_resolve_freight_review: {
        Args: { p_note: string; p_trip_id: string };
        Returns: undefined;
      };
      admin_set_company_commission: {
        Args: { p_bps: number; p_company_id: string };
        Returns: undefined;
      };
      admin_set_company_payment_terms: {
        Args: { p_company_id: string; p_days: number };
        Returns: undefined;
      };
      admin_set_company_taxpayer_type: {
        Args: {
          p_company_id: string;
          p_legal_representative_name?: string;
          p_taxpayer_type: Database['public']['Enums']['taxpayer_type'];
        };
        Returns: boolean;
      };
      admin_set_logistics: { Args: { p_on: boolean; p_user_id: string }; Returns: undefined };
      admin_set_platform_setting: { Args: { p_key: string; p_value: Json }; Returns: undefined };
      admin_set_segment_toll: {
        Args: {
          p_amount_cents?: number;
          p_data_status: Database['public']['Enums']['road_data_status'];
          p_segment_id: string;
          p_source: string;
          p_source_url?: string;
          p_valid_from: string;
          p_vehicle_class: Database['public']['Enums']['toll_vehicle_class'];
        };
        Returns: undefined;
      };
      admin_update_subscription_plan: {
        Args: {
          p_active: boolean;
          p_amount_cents: number;
          p_description: string;
          p_name: string;
          p_plan_id: string;
          p_stripe_price_id: string;
        };
        Returns: undefined;
      };
      admin_upsert_corridor: {
        Args: {
          p_archived?: boolean;
          p_bidirectional: boolean;
          p_code: string;
          p_destination_city: string;
          p_destination_lat: number;
          p_destination_lng: number;
          p_destination_radius_km: number;
          p_destination_state: string;
          p_id?: string;
          p_name: string;
          p_origin_city: string;
          p_origin_lat: number;
          p_origin_lng: number;
          p_origin_radius_km: number;
          p_origin_state: string;
          p_segment_ids: string[];
        };
        Returns: string;
      };
      admin_upsert_road_segment: {
        Args: {
          p_archived?: boolean;
          p_code: string;
          p_data_status: Database['public']['Enums']['road_data_status'];
          p_distance_km: number;
          p_from_city: string;
          p_from_lat: number;
          p_from_lng: number;
          p_from_state: string;
          p_highway?: string;
          p_id?: string;
          p_is_toll: boolean;
          p_name: string;
          p_notes?: string;
          p_source: string;
          p_source_date: string;
          p_source_url?: string;
          p_to_city: string;
          p_to_lat: number;
          p_to_lng: number;
          p_to_state: string;
        };
        Returns: string;
      };
      admin_upsert_segment_risk: {
        Args: {
          p_archived?: boolean;
          p_data_status: Database['public']['Enums']['road_data_status'];
          p_description: string;
          p_from_hour: number;
          p_id?: string;
          p_level: Database['public']['Enums']['road_risk_level'];
          p_observed_on: string;
          p_segment_id: string;
          p_source: string;
          p_source_url?: string;
          p_to_hour: number;
        };
        Returns: string;
      };
      annual_cargo_policy: {
        Args: { p_at?: string; p_trip_id: string };
        Returns: {
          approved_at: string;
          document_id: string;
          expires_at: string;
        }[];
      };
      apply_load_payload: {
        Args: {
          p_load: Omit<
            Database['public']['Tables']['loads']['Row'],
            Database['public']['Tables']['loads']['ComputedFields']
          >;
          p_payload: Json;
        };
        Returns: {
          accepted_offer_id: string | null;
          agreed_price_cents: number | null;
          archived_at: string | null;
          axle_configuration: string | null;
          body_length_ft: number | null;
          body_type: Database['public']['Enums']['unit_type'] | null;
          brokered: boolean;
          cancellation_reason: string | null;
          cancelled_at: string | null;
          cargo_type: Database['public']['Enums']['cargo_type'];
          carrier_company_id: string | null;
          contracted_at: string | null;
          created_at: string;
          created_by: string | null;
          delivery_window_end: string;
          delivery_window_start: string;
          description: string;
          destination_address: string;
          destination_city: string;
          destination_lat: number;
          destination_lng: number;
          destination_location: unknown;
          destination_place_id: string | null;
          destination_state: string;
          double_trailer: boolean | null;
          id: string;
          loading_minutes: number | null;
          notes: string | null;
          origin_address: string;
          origin_city: string;
          origin_lat: number;
          origin_lng: number;
          origin_location: unknown;
          origin_place_id: string | null;
          origin_state: string;
          pickup_window_end: string;
          pickup_window_start: string;
          proposed_price_cents: number;
          published_at: string | null;
          shipper_company_id: string;
          special_requirements: Database['public']['Enums']['special_requirement'][];
          status: Database['public']['Enums']['load_status'];
          truck_type: Database['public']['Enums']['truck_type'] | null;
          unit_type: Database['public']['Enums']['unit_type'];
          unloading_minutes: number | null;
          updated_at: string;
          volume_m3: number | null;
          weight_kg: number;
        };
        SetofOptions: {
          from: '*';
          to: 'loads';
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      apply_load_unit: {
        Args: {
          p_load: Omit<
            Database['public']['Tables']['loads']['Row'],
            Database['public']['Tables']['loads']['ComputedFields']
          >;
          p_payload: Json;
        };
        Returns: {
          accepted_offer_id: string | null;
          agreed_price_cents: number | null;
          archived_at: string | null;
          axle_configuration: string | null;
          body_length_ft: number | null;
          body_type: Database['public']['Enums']['unit_type'] | null;
          brokered: boolean;
          cancellation_reason: string | null;
          cancelled_at: string | null;
          cargo_type: Database['public']['Enums']['cargo_type'];
          carrier_company_id: string | null;
          contracted_at: string | null;
          created_at: string;
          created_by: string | null;
          delivery_window_end: string;
          delivery_window_start: string;
          description: string;
          destination_address: string;
          destination_city: string;
          destination_lat: number;
          destination_lng: number;
          destination_location: unknown;
          destination_place_id: string | null;
          destination_state: string;
          double_trailer: boolean | null;
          id: string;
          loading_minutes: number | null;
          notes: string | null;
          origin_address: string;
          origin_city: string;
          origin_lat: number;
          origin_lng: number;
          origin_location: unknown;
          origin_place_id: string | null;
          origin_state: string;
          pickup_window_end: string;
          pickup_window_start: string;
          proposed_price_cents: number;
          published_at: string | null;
          shipper_company_id: string;
          special_requirements: Database['public']['Enums']['special_requirement'][];
          status: Database['public']['Enums']['load_status'];
          truck_type: Database['public']['Enums']['truck_type'] | null;
          unit_type: Database['public']['Enums']['unit_type'];
          unloading_minutes: number | null;
          updated_at: string;
          volume_m3: number | null;
          weight_kg: number;
        };
        SetofOptions: {
          from: '*';
          to: 'loads';
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      apply_offer_acceptance: {
        Args: {
          p_offer: Omit<
            Database['public']['Tables']['offers']['Row'],
            Database['public']['Tables']['offers']['ComputedFields']
          >;
        };
        Returns: string;
      };
      approve_brokered_quote: {
        Args: { p_client_price_cents: number; p_load_id: string; p_revision?: number };
        Returns: undefined;
      };
      archive_business_unit: { Args: { p_id: string }; Returns: undefined };
      assert_billing_allows: { Args: { p_company_id: string }; Returns: undefined };
      assert_brokered_margin: {
        Args: { p_amount_cents: number; p_load_id: string };
        Returns: undefined;
      };
      assert_client_may_grant: {
        Args: {
          p_manager: Omit<
            Database['public']['Tables']['client_members']['Row'],
            Database['public']['Tables']['client_members']['ComputedFields']
          >;
          p_perms: string[];
        };
        Returns: undefined;
      };
      assert_coordinates: { Args: { p_lat: number; p_lng: number }; Returns: undefined };
      assert_operator_documents_ready: { Args: { p_operator_id: string }; Returns: undefined };
      assert_pickup_open: { Args: { p_load_id: string }; Returns: undefined };
      assert_road_source: {
        Args: { p_date: string; p_date_field: string; p_source: string; p_source_url: string };
        Returns: undefined;
      };
      assert_tolls_in_price: {
        Args: { p_price_cents: number; p_tolls_cents: number };
        Returns: undefined;
      };
      assert_trip_event_order: {
        Args: {
          p_at: string;
          p_trip: Omit<
            Database['public']['Tables']['trips']['Row'],
            Database['public']['Tables']['trips']['ComputedFields']
          >;
        };
        Returns: undefined;
      };
      assert_trip_timestamp: {
        Args: {
          p_at: string;
          p_trip: Omit<
            Database['public']['Tables']['trips']['Row'],
            Database['public']['Tables']['trips']['ComputedFields']
          >;
          p_what: string;
        };
        Returns: undefined;
      };
      assert_vehicle_can_travel: { Args: { p_vehicle_id: string }; Returns: undefined };
      assert_vehicle_documents_ready: { Args: { p_vehicle_id: string }; Returns: undefined };
      assert_vehicle_in_unit: {
        Args: { p_business_unit_id: string; p_vehicle_id: string };
        Returns: undefined;
      };
      assign_load_responsible: {
        Args: { p_load_id: string; p_responsible_id?: string };
        Returns: undefined;
      };
      assign_trip: {
        Args: { p_operator_id: string; p_trip_id: string; p_vehicle_id: string };
        Returns: undefined;
      };
      attach_csf_qr: { Args: { p_document_id: string; p_url: string }; Returns: undefined };
      attach_ine_qr: { Args: { p_document_id: string; p_url: string }; Returns: undefined };
      auth_attempt_decision: {
        Args: { p_kind: string; p_now?: string; p_user: string; p_valid: boolean };
        Returns: Json;
      };
      auth_business_unit_ids: { Args: Record<PropertyKey, never>; Returns: string[] };
      auth_carrier_company_id: { Args: Record<PropertyKey, never>; Returns: string };
      auth_client_company_id: { Args: { p_perms: string[] }; Returns: string };
      auth_company_id: { Args: Record<PropertyKey, never>; Returns: string };
      auth_fleet_company_id: { Args: Record<PropertyKey, never>; Returns: string };
      auth_is_manager: { Args: Record<PropertyKey, never>; Returns: boolean };
      auth_managed_company_id: { Args: Record<PropertyKey, never>; Returns: string };
      auth_operator_id: { Args: Record<PropertyKey, never>; Returns: string };
      auth_reached_load_ids: { Args: Record<PropertyKey, never>; Returns: string[] };
      auth_role: {
        Args: Record<PropertyKey, never>;
        Returns: Database['public']['Enums']['user_role'];
      };
      auth_shipper_company_id: { Args: Record<PropertyKey, never>; Returns: string };
      authorize_shared_document_view_service: {
        Args: { p_share_id: string; p_user_id: string };
        Returns: string;
      };
      backfill_document_shares: { Args: Record<PropertyKey, never>; Returns: number };
      begin_sat_list_import_service: { Args: { p_list: string }; Returns: string };
      billing_apply_event_service: {
        Args: {
          p_cancel_at_period_end: boolean;
          p_current_period_end: string;
          p_customer_id: string;
          p_event_id: string;
          p_event_type: string;
          p_fetched_at: string;
          p_price_id: string;
          p_stripe_status: string;
          p_subscription_id: string;
        };
        Returns: string;
      };
      billing_begin_checkout_service: {
        Args: { p_company_id: string; p_discard_session_id?: string; p_price_id: string };
        Returns: {
          action: string;
          lease_id: string;
          session_id: string;
          url: string;
        }[];
      };
      billing_company_plan_id: { Args: { p_company_id: string }; Returns: string };
      billing_link_customer_service: {
        Args: { p_company_id: string; p_customer_id: string };
        Returns: string;
      };
      billing_map_stripe_status: {
        Args: { p_status: string };
        Returns: Database['public']['Enums']['subscription_status'];
      };
      billing_save_checkout_service: {
        Args: {
          p_company_id: string;
          p_expires_at: string;
          p_lease_id: string;
          p_price_id: string;
          p_session_id: string;
          p_url: string;
        };
        Returns: boolean;
      };
      billing_session_context_service: {
        Args: { p_plan_code?: string; p_user_id: string };
        Returns: {
          company_id: string;
          stripe_customer_id: string;
          stripe_price_id: string;
        }[];
      };
      billing_settings: { Args: Record<PropertyKey, never>; Returns: Record<string, unknown> };
      business_unit_name: { Args: { p_name: string }; Returns: string };
      business_units_mark_internal: { Args: Record<PropertyKey, never>; Returns: number };
      can_operate_unit: { Args: { p_unit_id: string }; Returns: boolean };
      can_see_trip: { Args: { p_trip_id: string }; Returns: boolean };
      cancel_load: { Args: { p_load_id: string; p_reason?: string }; Returns: undefined };
      cancel_trip:
        | { Args: { p_reason: string; p_trip_id: string }; Returns: undefined }
        | {
            Args: {
              p_notes: string;
              p_reason_code: Database['public']['Enums']['trip_cancellation_reason'];
              p_trip_id: string;
            };
            Returns: undefined;
          };
      cargo_insurance_notice_data: {
        Args: {
          p_audience: string;
          p_trip: Omit<
            Database['public']['Tables']['trips']['Row'],
            Database['public']['Tables']['trips']['ComputedFields']
          >;
        };
        Returns: Json;
      };
      carrier_company_rating_summary: { Args: Record<PropertyKey, never>; Returns: Json };
      carrier_freight_ledger: {
        Args: Record<PropertyKey, never>;
        Returns: {
          business_unit_id: string;
          commission_bps: number;
          commission_cents: number;
          delivered_at: string;
          destination_city: string;
          due_on: string;
          freight_cents: number;
          ledger_id: string;
          load_id: string;
          net_cents: number;
          origin_city: string;
          paid_cents: number;
          payments: Json;
          pending_cents: number;
          quick_pay_approved_at: string;
          quick_pay_blocker: string;
          quick_pay_fee_bps: number;
          quick_pay_fee_cents: number;
          quick_pay_net_cents: number;
          quick_pay_rejected_at: string;
          quick_pay_rejection_reason: string;
          quick_pay_requested_at: string;
          status: Database['public']['Enums']['freight_carrier_status'];
          trip_created_at: string;
          trip_id: string;
          trip_status: Database['public']['Enums']['trip_status'];
        }[];
      };
      carrier_load_missing_data: {
        Args: { p_load_ids: string[] };
        Returns: {
          load_id: string;
          missing: string[];
          vehicle_id: string;
        }[];
      };
      carrier_offer_units: { Args: { p_load_id: string }; Returns: string[] };
      carrier_owner_operator_gate: { Args: Record<PropertyKey, never>; Returns: Json };
      carrier_quick_pay_fee_bps: { Args: Record<PropertyKey, never>; Returns: number };
      carrier_rating_summaries: {
        Args: { p_company_ids: string[] };
        Returns: {
          average: number;
          company_id: string;
          ratings: number;
        }[];
      };
      carrier_receives_loads: { Args: { p_company_id: string }; Returns: boolean };
      carrier_trip_profit_summary: {
        Args: { p_from: string; p_to: string };
        Returns: {
          delivered_at: string;
          destination_city: string;
          expenses_cents: number;
          income_cents: number;
          origin_city: string;
          profit_cents: number;
          settlement_status: string;
          trip_id: string;
        }[];
      };
      check_backhaul: { Args: { p_source: string; p_trip_id: string }; Returns: undefined };
      check_freight_invoice_service: {
        Args: {
          p_cfdi_uuid: string;
          p_currency: string;
          p_direction: Database['public']['Enums']['freight_invoice_direction'];
          p_issuer_rfc: string;
          p_receiver_rfc: string;
          p_total_cents: number;
          p_trip_id: string;
          p_user_id: string;
        };
        Returns: Json;
      };
      check_offer_fields: {
        Args: {
          p_amount_cents: number;
          p_carrier_company_id: string;
          p_conditions: string;
          p_side: Database['public']['Enums']['offer_side'];
          p_vehicle_id: string;
        };
        Returns: undefined;
      };
      claim_csf_check_service: { Args: Record<PropertyKey, never>; Returns: Json };
      claim_notifications: {
        Args: { p_lease_seconds?: number; p_limit?: number };
        Returns: {
          attempt: number;
          created_at: string;
          data: Json;
          email: string;
          email_pending: boolean;
          id: string;
          push_pending: boolean;
          push_tokens: string[];
          role: Database['public']['Enums']['user_role'];
          type: Database['public']['Enums']['notification_type'];
          user_id: string;
          web_push_pending: boolean;
          web_push_subscriptions: Json;
        }[];
      };
      clear_vehicle_availability: { Args: { p_vehicle_id: string }; Returns: undefined };
      client_administration: {
        Args: { p_company_id: string };
        Returns: {
          active: boolean;
          created_at: string;
          email: string;
          email_confirmed: boolean;
          full_name: string;
          is_principal: boolean;
          user_id: string;
        }[];
      };
      client_allows: { Args: { p_perm: string }; Returns: boolean };
      client_assigned_truck: {
        Args: { p_trip_id: string };
        Returns: {
          body_length_ft: number;
          body_type: Database['public']['Enums']['unit_type'];
          carrier_name: string;
          double_trailer: boolean;
          has_camera: boolean;
          has_gps: boolean;
          operator_name: string;
          plate: string;
          truck_type: Database['public']['Enums']['truck_type'];
        }[];
      };
      client_invitation_alive: {
        Args: {
          p_invitation: Omit<
            Database['public']['Tables']['invitations']['Row'],
            Database['public']['Tables']['invitations']['ComputedFields']
          >;
        };
        Returns: boolean;
      };
      client_loads: {
        Args: Record<PropertyKey, never>;
        Returns: {
          accepted_offer_id: string;
          agreed_price_cents: number;
          archived_at: string;
          axle_configuration: string;
          body_length_ft: number;
          body_type: Database['public']['Enums']['unit_type'];
          brokered: boolean;
          brokered_status: Database['public']['Enums']['brokered_quote_status'];
          cancellation_reason: string;
          cancelled_at: string;
          cargo_type: Database['public']['Enums']['cargo_type'];
          carrier_company_id: string;
          contracted_at: string;
          created_at: string;
          created_by: string;
          declared_value_cents: number;
          delivery_window_end: string;
          delivery_window_start: string;
          description: string;
          destination_address: string;
          destination_city: string;
          destination_lat: number;
          destination_lng: number;
          destination_place_id: string;
          destination_state: string;
          double_trailer: boolean;
          id: string;
          insurance_requirements: string;
          loading_minutes: number;
          manager_notes: string;
          notes: string;
          origin_address: string;
          origin_city: string;
          origin_lat: number;
          origin_lng: number;
          origin_place_id: string;
          origin_state: string;
          pickup_window_end: string;
          pickup_window_start: string;
          proposed_price_cents: number;
          published_at: string;
          quoted_at: string;
          reopened_at: string;
          requirements_text: string;
          revision: number;
          shipper_company_id: string;
          special_requirements: Database['public']['Enums']['special_requirement'][];
          status: Database['public']['Enums']['load_status'];
          target_price_cents: number;
          tolls_cents: number;
          trip_status: Database['public']['Enums']['trip_status'];
          truck_type: Database['public']['Enums']['truck_type'];
          unit_type: Database['public']['Enums']['unit_type'];
          unloading_minutes: number;
          updated_at: string;
          volume_m3: number;
          weight_kg: number;
        }[];
      };
      client_notice_allowed: {
        Args: { p_data: Json; p_type: Database['public']['Enums']['notification_type'] };
        Returns: boolean;
      };
      client_notice_perm: {
        Args: { p_data: Json; p_type: Database['public']['Enums']['notification_type'] };
        Returns: string;
      };
      client_notice_reaches: {
        Args: {
          p_data: Json;
          p_type: Database['public']['Enums']['notification_type'];
          p_user_id: string;
        };
        Returns: boolean;
      };
      client_notice_visible: {
        Args: { p_data: Json; p_type: Database['public']['Enums']['notification_type'] };
        Returns: boolean;
      };
      client_pays_trip: { Args: { p_trip_id: string }; Returns: boolean };
      client_permission_set: { Args: { p_perms: string[] }; Returns: string[] };
      client_reads_conversation: { Args: { p_conversation_id: string }; Returns: boolean };
      client_team: {
        Args: Record<PropertyKey, never>;
        Returns: {
          active: boolean;
          created_at: string;
          deactivated_at: string;
          email: string;
          full_name: string;
          is_principal: boolean;
          permissions: string[];
          user_id: string;
        }[];
      };
      client_team_history: {
        Args: { p_before_at?: string; p_before_id?: string; p_limit?: number };
        Returns: {
          actor_name: string;
          event: string;
          id: string;
          load_id: string;
          load_route: string;
          occurred_at: string;
          permissions_after: string[];
          permissions_before: string[];
          reason: string;
          subject_name: string;
        }[];
      };
      client_user_holds: { Args: { p_perms: string[]; p_user_id: string }; Returns: boolean };
      close_offers_of_changed_load: { Args: { p_load_id: string; p_route: Json }; Returns: number };
      company_billing_state: {
        Args: { p_company_id?: string };
        Returns: {
          billing_configured: boolean;
          cancel_at_period_end: boolean;
          checkout_available: boolean;
          company_id: string;
          current_period_end: string;
          effective_status: Database['public']['Enums']['subscription_status'];
          enforcement: string;
          has_customer: boolean;
          notice: string;
          pilot_ends_at: string;
          pilot_mode: boolean;
          plan_amount_cents: number;
          plan_code: string;
          plan_interval: string;
          plan_name: string;
          stored_status: Database['public']['Enums']['subscription_status'];
        }[];
      };
      company_missing_fields: { Args: { p_company_id: string }; Returns: string[] };
      company_missing_requirements: {
        Args: { p_company_id: string };
        Returns: {
          archived_at: string | null;
          auto_review_eligible: boolean;
          code: string;
          company_type: Database['public']['Enums']['company_type'] | null;
          created_at: string;
          description: string | null;
          id: string;
          is_required: boolean;
          name: string;
          optional_for: Database['public']['Enums']['company_type'][];
          owner_type: Database['public']['Enums']['document_owner_type'];
          requires_expiry: boolean;
          shareable_with_shipper: boolean;
          sort_order: number;
          taxpayer_type: Database['public']['Enums']['taxpayer_type'] | null;
          updated_at: string;
        }[];
        SetofOptions: {
          from: '*';
          to: 'document_requirements';
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      confirm_delivery: {
        Args: { p_client_event_id?: string; p_notes?: string; p_trip_id: string };
        Returns: undefined;
      };
      confirm_trip_coverage: {
        Args: { p_document_id: string; p_trip_id: string };
        Returns: undefined;
      };
      confirmed_phone_at: { Args: { p_phone: string; p_user_id: string }; Returns: string };
      consume_rate_limit: { Args: { p_bucket: string }; Returns: number };
      consume_service_rate_limit: {
        Args: { p_bucket: string; p_subject: string };
        Returns: number;
      };
      conversation_business_unit_id: { Args: { p_conversation_id: string }; Returns: string };
      coordinates_operator: { Args: { p_operator_id: string }; Returns: boolean };
      coordinator_runs_document_owner: {
        Args: {
          p_owner_id: string;
          p_owner_type: Database['public']['Enums']['document_owner_type'];
        };
        Returns: boolean;
      };
      correct_load: {
        Args: {
          p_accept_new_quote?: boolean;
          p_load: Json;
          p_load_id: string;
          p_revision: number;
          p_target_price_cents?: number;
        };
        Returns: string;
      };
      counter_offer: {
        Args: {
          p_amount_cents: number;
          p_conditions?: string;
          p_offer_id: string;
          p_vehicle_id?: string;
        };
        Returns: string;
      };
      create_business_unit: { Args: { p_name: string }; Returns: string };
      create_client_employee_invitation: {
        Args: { p_invitee_name: string; p_perms: string[]; p_valid_for_hours?: number };
        Returns: {
          expires_at: string;
          invitation_id: string;
          token: string;
        }[];
      };
      create_client_recovery_invitation: {
        Args: { p_company_id: string; p_invitee_name: string };
        Returns: {
          expires_at: string;
          invitation_id: string;
          token: string;
        }[];
      };
      create_company: {
        Args: {
          p_contact_email?: string;
          p_contact_name?: string;
          p_contact_phone?: string;
          p_legal_name: string;
          p_rfc: string;
        };
        Returns: string;
      };
      create_invitation: {
        Args: {
          p_business_unit_ids: string[];
          p_invitee_name?: string;
          p_invitee_phone?: string;
          p_kind: Database['public']['Enums']['invitation_kind'];
          p_operator_id?: string;
          p_valid_for_hours?: number;
        };
        Returns: {
          expires_at: string;
          invitation_id: string;
          token: string;
        }[];
      };
      create_load: { Args: { p_load: Json }; Returns: string };
      create_logistics_company_invitation: {
        Args: {
          p_invitee_name?: string;
          p_kind: Database['public']['Enums']['invitation_kind'];
          p_valid_for_hours?: number;
        };
        Returns: {
          expires_at: string;
          invitation_id: string;
          token: string;
        }[];
      };
      create_logistics_employee_invitation: {
        Args: { p_invitee_name?: string; p_valid_for_hours?: number };
        Returns: {
          expires_at: string;
          invitation_id: string;
          token: string;
        }[];
      };
      create_share_link: {
        Args: {
          p_kind: Database['public']['Enums']['share_link_kind'];
          p_load_id?: string;
          p_trip_id?: string;
          p_valid_for_hours?: number;
        };
        Returns: {
          expires_at: string;
          id: string;
          token: string;
        }[];
      };
      create_trip_for_accepted_offer: { Args: { p_offer_id: string }; Returns: string };
      create_trip_operator_link: {
        Args: { p_trip_id: string };
        Returns: {
          expires_at: string;
          id: string;
          token: string;
        }[];
      };
      csf_check_mode: { Args: Record<PropertyKey, never>; Returns: string };
      csf_checks_waiting: {
        Args: { p_mode: string };
        Returns: {
          document_id: string;
        }[];
      };
      csf_needs_person: { Args: { p_document_id: string }; Returns: boolean };
      current_terms_version: { Args: Record<PropertyKey, never>; Returns: string };
      deactivate_client_employee: { Args: { p_user_id: string }; Returns: undefined };
      deactivate_logistics_employee: { Args: { p_user_id: string }; Returns: undefined };
      delete_push_tokens: { Args: { p_tokens: string[] }; Returns: number };
      delete_trip_expense: { Args: { p_id: string }; Returns: undefined };
      delete_web_push_subscriptions: { Args: { p_ids: string[] }; Returns: number };
      device_time_ahead: { Args: { p_at: string }; Returns: boolean };
      discard_orphan_operator_service: {
        Args: { p_email: string; p_nonce?: string };
        Returns: boolean;
      };
      discard_unredeemed_operator_service: { Args: { p_user_id: string }; Returns: boolean };
      document_is_shareable: { Args: { p_document_id: string }; Returns: boolean };
      document_owner_company_id: {
        Args: {
          p_owner_id: string;
          p_owner_type: Database['public']['Enums']['document_owner_type'];
        };
        Returns: string;
      };
      document_share_active: { Args: { p_share_id: string }; Returns: boolean };
      document_shares_lock: { Args: { p_carrier_company_id: string }; Returns: undefined };
      document_source_check_json: { Args: { p_document_id: string }; Returns: Json };
      dwell_hour_band: { Args: { p_at: string }; Returns: string };
      expire_stale_loads: { Args: Record<PropertyKey, never>; Returns: number };
      finance_expense_kinds: { Args: Record<PropertyKey, never>; Returns: string[] };
      finance_expenses_accrued: {
        Args: Record<PropertyKey, never>;
        Returns: {
          accrual_month: string;
          amount_cents: number;
          below_line: boolean;
          expense_id: string;
          in_margin: boolean;
          kind: string;
          trip_id: string;
        }[];
      };
      finance_range_months: { Args: { p_from: string; p_to: string }; Returns: string[] };
      finish_csf_check_service: {
        Args: {
          p_document_id: string;
          p_qr_url?: string;
          p_reasons: string[];
          p_state: string;
          p_token: string;
        };
        Returns: string;
      };
      finish_sat_list_import_service: {
        Args: {
          p_error?: string;
          p_import_id: string;
          p_list_date?: string;
          p_skipped_count?: number;
        };
        Returns: string;
      };
      freight_approve_quick_pay: {
        Args: { p_confirm_over_limit?: boolean; p_trip_id: string };
        Returns: Json;
      };
      freight_carrier_invoice_blocker: { Args: { p_trip_id: string }; Returns: string };
      freight_commission_cents: {
        Args: { p_amount_cents: number; p_bps: number };
        Returns: number;
      };
      freight_default_commission_bps: { Args: Record<PropertyKey, never>; Returns: number };
      freight_due_on: { Args: { p_delivered_at: string; p_terms_days: number }; Returns: string };
      freight_effective_carrier_status: {
        Args: {
          p_client_status: Database['public']['Enums']['freight_client_status'];
          p_due_on: string;
          p_status: Database['public']['Enums']['freight_carrier_status'];
        };
        Returns: Database['public']['Enums']['freight_carrier_status'];
      };
      freight_effective_client_status: {
        Args: { p_due_on: string; p_status: Database['public']['Enums']['freight_client_status'] };
        Returns: Database['public']['Enums']['freight_client_status'];
      };
      freight_invoice_failures: {
        Args: {
          p_cfdi_uuid: string;
          p_currency: string;
          p_direction: Database['public']['Enums']['freight_invoice_direction'];
          p_issuer_rfc: string;
          p_ledger: Omit<
            Database['public']['Tables']['freight_ledgers']['Row'],
            Database['public']['Tables']['freight_ledgers']['ComputedFields']
          >;
          p_receiver_rfc: string;
          p_total_cents: number;
          p_trip: Omit<
            Database['public']['Tables']['trips']['Row'],
            Database['public']['Tables']['trips']['ComputedFields']
          >;
        };
        Returns: Record<string, unknown>;
      };
      freight_invoice_uploader_allowed: {
        Args: {
          p_direction: Database['public']['Enums']['freight_invoice_direction'];
          p_trip: Omit<
            Database['public']['Tables']['trips']['Row'],
            Database['public']['Tables']['trips']['ComputedFields']
          >;
          p_user_id: string;
        };
        Returns: boolean;
      };
      freight_is_valid_commission: { Args: { p_value: Json }; Returns: boolean };
      freight_is_valid_exposure_limit: { Args: { p_value: Json }; Returns: boolean };
      freight_is_valid_quick_pay_fee: { Args: { p_value: Json }; Returns: boolean };
      freight_ledger_create: {
        Args: {
          p_trip: Omit<
            Database['public']['Tables']['trips']['Row'],
            Database['public']['Tables']['trips']['ComputedFields']
          >;
        };
        Returns: undefined;
      };
      freight_notification_data: {
        Args: { p_amount_cents: number; p_extra: Json; p_ledger_id: string };
        Returns: Json;
      };
      freight_quick_pay_blocker: {
        Args: {
          p_ledger: Omit<
            Database['public']['Tables']['freight_ledgers']['Row'],
            Database['public']['Tables']['freight_ledgers']['ComputedFields']
          >;
          p_trip: Omit<
            Database['public']['Tables']['trips']['Row'],
            Database['public']['Tables']['trips']['ComputedFields']
          >;
        };
        Returns: string;
      };
      freight_quick_pay_exposure_cents: { Args: Record<PropertyKey, never>; Returns: number };
      freight_quick_pay_exposure_limit_cents: { Args: Record<PropertyKey, never>; Returns: number };
      freight_quick_pay_fee_bps: { Args: Record<PropertyKey, never>; Returns: number };
      freight_record_payment: {
        Args: {
          p_amount_cents: number;
          p_direction: Database['public']['Enums']['freight_payment_direction'];
          p_note?: string;
          p_paid_on: string;
          p_spei_reference: string;
          p_trip_id: string;
        };
        Returns: string;
      };
      freight_reject_quick_pay: {
        Args: { p_reason: string; p_trip_id: string };
        Returns: undefined;
      };
      freight_today: { Args: Record<PropertyKey, never>; Returns: string };
      freight_validate_carrier_invoices: { Args: { p_rfc: string }; Returns: number };
      fulmis_rfc: { Args: Record<PropertyKey, never>; Returns: string };
      get_route_distances: {
        Args: { p_legs: Json };
        Returns: {
          destination_lat: number;
          destination_lng: number;
          distance_km: number;
          duration_minutes: number;
          origin_lat: number;
          origin_lng: number;
        }[];
      };
      get_route_path_service: { Args: { p_key: string }; Returns: Json };
      has_location_consent: { Args: Record<PropertyKey, never>; Returns: boolean };
      has_logistics_permission: { Args: { p_perm: string }; Returns: boolean };
      hook_mfa_verification_attempt: { Args: { event: Json }; Returns: Json };
      hook_password_verification_attempt: { Args: { event: Json }; Returns: Json };
      internal_chat_inbox: {
        Args: { p_trip_ids?: string[] };
        Returns: {
          conversation_id: string;
          destination_city: string;
          last_message_at: string;
          last_message_attachments: number;
          last_message_body: string;
          last_sender_id: string;
          operator_name: string;
          origin_city: string;
          trip_id: string;
          trip_status: Database['public']['Enums']['trip_status'];
          unread_count: number;
        }[];
      };
      invitation_preview: {
        Args: { p_token: string };
        Returns: {
          business_unit_names: string[];
          company_legal_name: string;
          expires_at: string;
          invitee_name: string;
          invitee_phone: string;
          inviter_name: string;
          kind: Database['public']['Enums']['invitation_kind'];
        }[];
      };
      invitation_token_hash: { Args: { p_token: string }; Returns: string };
      invoke_csf_checks: { Args: Record<PropertyKey, never>; Returns: number };
      invoke_function_lambda: { Args: { p_body: Json; p_function: string }; Returns: boolean };
      invoke_notification_dispatcher: { Args: Record<PropertyKey, never>; Returns: number };
      invoke_sat_list_imports: { Args: Record<PropertyKey, never>; Returns: number };
      is_admin: { Args: Record<PropertyKey, never>; Returns: boolean };
      is_collection_notification: {
        Args: { p_type: Database['public']['Enums']['notification_type'] };
        Returns: boolean;
      };
      is_company_approved: { Args: Record<PropertyKey, never>; Returns: boolean };
      is_conversation_participant: { Args: { p_conversation_id: string }; Returns: boolean };
      is_ine_url: { Args: { p_url: string }; Returns: boolean };
      is_logistics: { Args: Record<PropertyKey, never>; Returns: boolean };
      is_sat_url: { Args: { p_url: string }; Returns: boolean };
      is_web_push_endpoint: { Args: { p_endpoint: string }; Returns: boolean };
      issue_operator_provisioning_ticket_service: {
        Args: { p_email: string; p_nonce: string };
        Returns: undefined;
      };
      issue_trip_settlement: { Args: { p_trip_id: string }; Returns: undefined };
      keep_unchanged_load_values: {
        Args: {
          p_new: Omit<
            Database['public']['Tables']['loads']['Row'],
            Database['public']['Tables']['loads']['ComputedFields']
          >;
          p_old: Omit<
            Database['public']['Tables']['loads']['Row'],
            Database['public']['Tables']['loads']['ComputedFields']
          >;
        };
        Returns: {
          accepted_offer_id: string | null;
          agreed_price_cents: number | null;
          archived_at: string | null;
          axle_configuration: string | null;
          body_length_ft: number | null;
          body_type: Database['public']['Enums']['unit_type'] | null;
          brokered: boolean;
          cancellation_reason: string | null;
          cancelled_at: string | null;
          cargo_type: Database['public']['Enums']['cargo_type'];
          carrier_company_id: string | null;
          contracted_at: string | null;
          created_at: string;
          created_by: string | null;
          delivery_window_end: string;
          delivery_window_start: string;
          description: string;
          destination_address: string;
          destination_city: string;
          destination_lat: number;
          destination_lng: number;
          destination_location: unknown;
          destination_place_id: string | null;
          destination_state: string;
          double_trailer: boolean | null;
          id: string;
          loading_minutes: number | null;
          notes: string | null;
          origin_address: string;
          origin_city: string;
          origin_lat: number;
          origin_lng: number;
          origin_location: unknown;
          origin_place_id: string | null;
          origin_state: string;
          pickup_window_end: string;
          pickup_window_start: string;
          proposed_price_cents: number;
          published_at: string | null;
          shipper_company_id: string;
          special_requirements: Database['public']['Enums']['special_requirement'][];
          status: Database['public']['Enums']['load_status'];
          truck_type: Database['public']['Enums']['truck_type'] | null;
          unit_type: Database['public']['Enums']['unit_type'];
          unloading_minutes: number | null;
          updated_at: string;
          volume_m3: number | null;
          weight_kg: number;
        };
        SetofOptions: {
          from: '*';
          to: 'loads';
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      load_brokered: { Args: { p_load_id: string }; Returns: boolean };
      load_change_list: {
        Args: {
          p_new: Omit<
            Database['public']['Tables']['loads']['Row'],
            Database['public']['Tables']['loads']['ComputedFields']
          >;
          p_new_details: Omit<
            Database['public']['Tables']['load_private_details']['Row'],
            Database['public']['Tables']['load_private_details']['ComputedFields']
          >;
          p_old: Omit<
            Database['public']['Tables']['loads']['Row'],
            Database['public']['Tables']['loads']['ComputedFields']
          >;
          p_old_details: Omit<
            Database['public']['Tables']['load_private_details']['Row'],
            Database['public']['Tables']['load_private_details']['ComputedFields']
          >;
        };
        Returns: Json;
      };
      load_changes_need_review: { Args: { p_changes: Json }; Returns: boolean };
      load_is_brokered: { Args: { p_load_id: string }; Returns: boolean };
      load_negotiation_carriers: {
        Args: { p_load_id: string };
        Returns: {
          carrier_company_id: string;
          carrier_legal_name: string;
          carrier_status: Database['public']['Enums']['verification_status'];
          conversation_id: string;
          negotiation_id: string;
          unread_messages: number;
        }[];
      };
      load_offer_vehicles: {
        Args: { p_load_id: string };
        Returns: {
          capacity_kg: number;
          capacity_m3: number;
          documents_complete: boolean;
          features: Database['public']['Enums']['special_requirement'][];
          kind: Database['public']['Enums']['vehicle_kind'];
          model_year: number;
          unit_type: Database['public']['Enums']['unit_type'];
          vehicle_id: string;
        }[];
      };
      load_reaches_company: { Args: { p_company_id: string; p_load_id: string }; Returns: boolean };
      load_route_data: { Args: { p_load_id: string }; Returns: Json };
      load_route_plan: {
        Args: {
          p_carrier_company_id: string;
          p_load_id: string;
          p_toll_class: Database['public']['Enums']['toll_vehicle_class'];
        };
        Returns: {
          corridor_code: string;
          corridor_id: string;
          corridor_name: string;
          distance_km: number;
          reversed: boolean;
          segments: Json;
          toll_class: Database['public']['Enums']['toll_vehicle_class'];
          tolls_cents: number;
          tolls_missing: boolean;
        }[];
      };
      load_route_points_service: {
        Args: { p_carrier_company_id?: string; p_load_id: string };
        Returns: {
          points: Json;
          truck: Json;
        }[];
      };
      load_route_truck: { Args: { p_load_id: string }; Returns: Json };
      load_unit_fits: {
        Args: { p_company_id: string; p_load_id: string; p_receiving: boolean };
        Returns: {
          company_id: string;
          load_id: string;
          missing_axles: string[];
          missing_body: string[];
          tractor_id: string;
          vehicle_id: string;
        }[];
      };
      load_unit_matches: {
        Args: { p_company_id?: string; p_load_id?: string };
        Returns: {
          company_id: string;
          data_vehicle_id: string;
          load_id: string;
          missing: string[];
          vehicle_id: string;
        }[];
      };
      lock_client_administration: { Args: { p_company_id: string }; Returns: undefined };
      lock_client_employee: {
        Args: {
          p_manager: Omit<
            Database['public']['Tables']['client_members']['Row'],
            Database['public']['Tables']['client_members']['ComputedFields']
          >;
          p_user_id: string;
        };
        Returns: {
          active: boolean;
          company_id: string;
          created_at: string;
          deactivated_at: string | null;
          deactivated_by: string | null;
          invitation_id: string | null;
          invited_by: string | null;
          is_principal: boolean;
          password_changed_at: string | null;
          protected_until: string | null;
          updated_at: string;
          user_id: string;
        };
        SetofOptions: {
          from: '*';
          to: 'client_members';
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      lock_client_successor: {
        Args: { p_company_id: string; p_user_id: string };
        Returns: {
          active: boolean;
          company_id: string;
          created_at: string;
          deactivated_at: string | null;
          deactivated_by: string | null;
          invitation_id: string | null;
          invited_by: string | null;
          is_principal: boolean;
          password_changed_at: string | null;
          protected_until: string | null;
          updated_at: string;
          user_id: string;
        };
        SetofOptions: {
          from: '*';
          to: 'client_members';
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      lock_company_approved: { Args: { p_company_id: string }; Returns: boolean };
      lock_offer_for_response: {
        Args: { p_by: string; p_offer_id: string };
        Returns: {
          amount_cents: number;
          carrier_company_id: string;
          conditions: string | null;
          created_at: string;
          created_by: string | null;
          id: string;
          load_id: string;
          negotiation_id: string;
          parent_offer_id: string | null;
          responded_at: string | null;
          responded_by: string | null;
          shipper_company_id: string;
          side: Database['public']['Enums']['offer_side'];
          status: Database['public']['Enums']['offer_status'];
          status_reason: string | null;
          vehicle_id: string | null;
        };
        SetofOptions: {
          from: '*';
          to: 'offers';
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      lock_trip_as_operator: {
        Args: { p_trip_id: string };
        Returns: {
          assigned_at: string | null;
          business_unit_id: string;
          cancellation_reason: string | null;
          cancellation_reason_code: Database['public']['Enums']['trip_cancellation_reason'] | null;
          cancelled_at: string | null;
          cancelled_by_side: Database['public']['Enums']['trip_cancellation_side'] | null;
          carrier_company_id: string;
          closed_at: string | null;
          coverage_confirmation_required: boolean;
          created_at: string;
          delivered_at: string | null;
          estimated_unload_end_at: string | null;
          id: string;
          load_id: string;
          offer_id: string;
          operator_id: string | null;
          shipper_company_id: string;
          started_at: string | null;
          status: Database['public']['Enums']['trip_status'];
          updated_at: string;
          vehicle_id: string | null;
        };
        SetofOptions: {
          from: '*';
          to: 'trips';
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      log_load_correction: {
        Args: {
          p_load: Omit<
            Database['public']['Tables']['loads']['Row'],
            Database['public']['Tables']['loads']['ComputedFields']
          >;
        };
        Returns: undefined;
      };
      logistics_accept_offer: {
        Args: { p_offer_id: string };
        Returns: {
          approval: string;
          outcome: string;
          trip: string;
        }[];
      };
      logistics_activity_category: {
        Args: { p_new: Json; p_old: Json; p_table: string };
        Returns: string;
      };
      logistics_activity_detail: { Args: { p_data: Json }; Returns: Json };
      logistics_add_expense: {
        Args: {
          p_amount_cents: number;
          p_description: string;
          p_kind: string;
          p_paid_on?: string;
          p_spent_on: string;
          p_trip_id?: string;
        };
        Returns: string;
      };
      logistics_add_fixed_cost: {
        Args: {
          p_amount_cents: number;
          p_ends_on?: string;
          p_kind: string;
          p_name: string;
          p_starts_on: string;
        };
        Returns: string;
      };
      logistics_approve_quick_pay: {
        Args: { p_confirm_over_limit?: boolean; p_trip_id: string };
        Returns: Json;
      };
      logistics_assignees: {
        Args: Record<PropertyKey, never>;
        Returns: {
          active: boolean;
          full_name: string;
          is_principal: boolean;
          user_id: string;
        }[];
      };
      logistics_automatic_approvals: {
        Args: { p_limit?: number; p_offset?: number };
        Returns: Json;
      };
      logistics_available_trucks: {
        Args: {
          p_limit?: number;
          p_location?: string;
          p_offset?: number;
          p_unit_type?: Database['public']['Enums']['unit_type'];
        };
        Returns: {
          available_from: string;
          capacity_kg: number;
          city: string;
          company_name: string;
          kind: Database['public']['Enums']['vehicle_kind'];
          state: string;
          total_count: number;
          unit_type: Database['public']['Enums']['unit_type'];
        }[];
      };
      logistics_can_verify: { Args: Record<PropertyKey, never>; Returns: boolean };
      logistics_cancel_load: { Args: { p_load_id: string; p_reason: string }; Returns: undefined };
      logistics_cancel_trip: {
        Args: {
          p_notes: string;
          p_reason_code: Database['public']['Enums']['trip_cancellation_reason'];
          p_trip_id: string;
        };
        Returns: undefined;
      };
      logistics_carrier_holds: {
        Args: { p_company_id: string };
        Returns: {
          created_at: string;
          created_by_name: string;
          id: string;
          lift_reason: string;
          lifted_at: string;
          lifted_by_name: string;
          reason: string;
        }[];
      };
      logistics_checks_policy: { Args: { p_document_id: string }; Returns: boolean };
      logistics_company_invitations: {
        Args: Record<PropertyKey, never>;
        Returns: {
          accepted_at: string;
          accepted_company_id: string;
          accepted_company_name: string;
          created_at: string;
          created_by_name: string;
          expires_at: string;
          id: string;
          invitee_name: string;
          kind: Database['public']['Enums']['invitation_kind'];
          revoked_at: string;
        }[];
      };
      logistics_decide_margin_approval: {
        Args: { p_approval_id: string; p_approve: boolean; p_note?: string };
        Returns: string;
      };
      logistics_delete_budget: { Args: { p_kind: string; p_month: string }; Returns: undefined };
      logistics_delete_expense: { Args: { p_id: string }; Returns: undefined };
      logistics_directory_company: { Args: { p_company_id: string }; Returns: Json };
      logistics_directory_company_documents: {
        Args: { p_company_id: string; p_limit?: number; p_offset?: number };
        Returns: Json;
      };
      logistics_directory_company_summary: { Args: { p_company_id: string }; Returns: Json };
      logistics_directory_company_summary_json: {
        Args: { p_company_id: string; p_money: boolean };
        Returns: Json;
      };
      logistics_directory_company_vehicles: {
        Args: { p_company_id: string; p_limit?: number; p_offset?: number };
        Returns: Json;
      };
      logistics_directory_doc_expired: { Args: { p_document_id: string }; Returns: boolean };
      logistics_directory_list: {
        Args: {
          p_expired_only?: boolean;
          p_kind?: Database['public']['Enums']['company_type'];
          p_limit?: number;
          p_offset?: number;
          p_search?: string;
          p_status?: Database['public']['Enums']['verification_status'];
        };
        Returns: {
          available_count: number;
          billed_cents: number;
          created_at: string;
          documents_expired: number;
          documents_missing: number;
          documents_required: number;
          fleet_count: number;
          id: string;
          incidents_open: number;
          incidents_total: number;
          last_trip_at: string;
          legal_name: string;
          operators_count: number;
          pending_cents: number;
          rfc: string;
          routes_count: number;
          status: Database['public']['Enums']['verification_status'];
          total_count: number;
          trips_active: number;
          trips_cancelled: number;
          trips_completed: number;
          trips_total: number;
          type: Database['public']['Enums']['company_type'];
        }[];
      };
      logistics_directory_record_view: {
        Args: { p_actor: string; p_company_id: string; p_data?: Json; p_view: string };
        Returns: undefined;
      };
      logistics_directory_stats: {
        Args: { p_company_id: string; p_money: boolean };
        Returns: {
          available_count: number;
          billed_cents: number;
          documents_expired: number;
          documents_missing: number;
          documents_required: number;
          fleet_count: number;
          incidents_open: number;
          incidents_total: number;
          last_trip_at: string;
          operators_count: number;
          pending_cents: number;
          routes_count: number;
          trips_active: number;
          trips_cancelled: number;
          trips_completed: number;
          trips_total: number;
        }[];
      };
      logistics_document_file: { Args: { p_document_id: string }; Returns: string };
      logistics_document_object_audited: { Args: { p_name: string }; Returns: boolean };
      logistics_employee_activity: {
        Args: {
          p_before_at?: string;
          p_before_id?: string;
          p_category?: string;
          p_limit?: number;
          p_user_id: string;
        };
        Returns: {
          action: string;
          after_data: Json;
          before_data: Json;
          category: string;
          company_id: string;
          id: string;
          occurred_at: string;
          record_id: string;
          table_name: string;
        }[];
      };
      logistics_finance_accrual: {
        Args: { p_from: string; p_to: string };
        Returns: {
          below_line_cents: number;
          carrier_cost_cents: number;
          fixed_costs_cents: number;
          margin_bps: number;
          margin_cents: number;
          month: string;
          net_result_cents: number;
          operating_expenses_cents: number;
          revenue_cents: number;
          trip_expenses_cents: number;
          uafir_cents: number;
          uafir_cumulative_cents: number;
        }[];
      };
      logistics_finance_budget_vs_actual: {
        Args: { p_month: string };
        Returns: {
          actual_cents: number;
          budget_cents: number;
          kind: string;
          variance_cents: number;
        }[];
      };
      logistics_finance_can: { Args: { p_perm: string }; Returns: boolean };
      logistics_finance_cashflow: {
        Args: { p_from: string; p_to: string };
        Returns: {
          carrier_paid_cents: number;
          collected_cents: number;
          expenses_paid_cents: number;
          fixed_costs_paid_cents: number;
          month: string;
          net_cash_cents: number;
          net_cash_cumulative_cents: number;
        }[];
      };
      logistics_finance_open_items: {
        Args: { p_kind?: string };
        Returns: {
          aging_bucket: string;
          counterparty_company_id: string;
          counterparty_name: string;
          days_overdue: number;
          due_on: string;
          kind: string;
          ledger_id: string;
          open_cents: number;
          status: string;
          trip_id: string;
        }[];
      };
      logistics_finance_outcomes: {
        Args: { p_from: string; p_to: string };
        Returns: {
          cancelled_at: string;
          delivered_at: string;
          kind: string;
          reason_code: string;
        }[];
      };
      logistics_finance_payments: {
        Args: { p_limit?: number; p_offset?: number };
        Returns: {
          amount_cents: number;
          counterparty_name: string;
          destination_city: string;
          direction: Database['public']['Enums']['freight_payment_direction'];
          note: string;
          origin_city: string;
          paid_on: string;
          payment_id: string;
          recorded_at: string;
          recorded_by_name: string;
          reversal_reason: string;
          reversed_at: string;
          reversed_by_name: string;
          spei_reference: string;
          total: number;
          trip_id: string;
        }[];
      };
      logistics_finance_permitted: { Args: { p_perm: string }; Returns: boolean };
      logistics_finance_recordable: {
        Args: { p_limit?: number; p_offset?: number; p_search?: string };
        Returns: {
          counterparty_name: string;
          delivered_at: string;
          destination_city: string;
          direction: Database['public']['Enums']['freight_payment_direction'];
          due_on: string;
          origin_city: string;
          owed_cents: number;
          total: number;
          trip_created_on: string;
          trip_id: string;
        }[];
      };
      logistics_finance_trip_margins: {
        Args: { p_from: string; p_to: string };
        Returns: {
          carrier_cost_cents: number;
          carrier_name: string;
          delivered_at: string;
          destination_city: string;
          load_id: string;
          margin_bps: number;
          margin_cents: number;
          origin_city: string;
          revenue_cents: number;
          shipper_name: string;
          trip_expenses_cents: number;
          trip_id: string;
        }[];
      };
      logistics_finance_trip_options: {
        Args: Record<PropertyKey, never>;
        Returns: {
          created_at: string;
          destination_city: string;
          origin_city: string;
          trip_id: string;
        }[];
      };
      logistics_held_carriers: { Args: { p_company_ids: string[] }; Returns: string[] };
      logistics_hold_carrier: {
        Args: { p_company_id: string; p_reason: string };
        Returns: undefined;
      };
      logistics_home: {
        Args: Record<PropertyKey, never>;
        Returns: {
          active_trips: number;
          delayed_trips: number;
          open_incidents: number;
          pending_offers: number;
          quotes_waiting: number;
          to_quote: number;
          urgent_loads: number;
        }[];
      };
      logistics_home_allowed: { Args: Record<PropertyKey, never>; Returns: boolean };
      logistics_home_urgent_loads: {
        Args: { p_limit?: number };
        Returns: {
          destination_city: string;
          load_id: string;
          load_status: Database['public']['Enums']['load_status'];
          origin_city: string;
          pending_offers: number;
          pickup_window_start: string;
          quote_status: Database['public']['Enums']['brokered_quote_status'];
          shipper_name: string;
        }[];
      };
      logistics_incidents: {
        Args: {
          p_limit?: number;
          p_offset?: number;
          p_status?: Database['public']['Enums']['incident_status'];
        };
        Returns: {
          carrier_name: string;
          description: string;
          destination_city: string;
          incident_id: string;
          kind: Database['public']['Enums']['incident_kind'];
          occurred_at: string;
          origin_city: string;
          resolution: string;
          resolved_at: string;
          status: Database['public']['Enums']['incident_status'];
          total_count: number;
          trip_id: string;
          trip_status: Database['public']['Enums']['trip_status'];
        }[];
      };
      logistics_load_changes: {
        Args: { p_load_id: string };
        Returns: {
          carrier_price_before_cents: number;
          changed_at: string;
          changed_by_name: string;
          changes: Json;
          client_price_before_cents: number;
          id: string;
          offers_closed: number;
          price_withdrawn: boolean;
          quote_status_before: Database['public']['Enums']['brokered_quote_status'];
        }[];
      };
      logistics_load_facts: {
        Args: { p_load_id: string };
        Returns: {
          axle_configuration: string;
          body_length_ft: number;
          body_type: Database['public']['Enums']['unit_type'];
          cancellation_reason: string;
          cargo_type: Database['public']['Enums']['cargo_type'];
          declared_value_cents: number;
          delivery_window_end: string;
          delivery_window_start: string;
          description: string;
          destination_address: string;
          destination_city: string;
          destination_state: string;
          double_trailer: boolean;
          id: string;
          insurance_requirements: string;
          loading_minutes: number;
          manager_notes: string;
          notes: string;
          origin_address: string;
          origin_city: string;
          origin_state: string;
          pickup_window_end: string;
          pickup_window_start: string;
          requirements_text: string;
          special_requirements: Database['public']['Enums']['special_requirement'][];
          tolls_cents: number;
          trip_carrier_name: string;
          trip_delivered_at: string;
          trip_estimated_unload_end_at: string;
          trip_id: string;
          trip_status: Database['public']['Enums']['trip_status'];
          truck_type: Database['public']['Enums']['truck_type'];
          unit_type: Database['public']['Enums']['unit_type'];
          unloading_minutes: number;
          volume_m3: number;
          weight_kg: number;
        }[];
      };
      logistics_load_margin_approvals: {
        Args: { p_load_id: string };
        Returns: {
          approval_id: string;
          created_at: string;
          decided_at: string;
          decision_note: string;
          margin_cents: number;
          min_margin_cents: number;
          offer_id: string;
          requested_by: string;
          requester_name: string;
          status: string;
        }[];
      };
      logistics_load_offers: {
        Args: { p_load_id: string };
        Returns: {
          amount_cents: number;
          carrier_company_id: string;
          carrier_name: string;
          conditions: string;
          created_at: string;
          id: string;
          side: Database['public']['Enums']['offer_side'];
          status: Database['public']['Enums']['offer_status'];
          unit_type: Database['public']['Enums']['unit_type'];
          vehicle_id: string;
        }[];
      };
      logistics_load_reach: {
        Args: { p_load_id: string };
        Returns: {
          carriers: number;
          companies: number;
          incomplete: number;
        }[];
      };
      logistics_loads: {
        Args: {
          p_destination?: string;
          p_limit?: number;
          p_load_id?: string;
          p_load_statuses?: Database['public']['Enums']['load_status'][];
          p_offset?: number;
          p_origin?: string;
          p_pickup_from?: string;
          p_pickup_to?: string;
          p_quote_statuses?: Database['public']['Enums']['brokered_quote_status'][];
          p_responsible_id?: string;
          p_shipper?: string;
          p_unassigned?: boolean;
        };
        Returns: {
          agreed_price_cents: number;
          carrier_price_cents: number;
          client_price_cents: number;
          destination_city: string;
          load_id: string;
          load_status: Database['public']['Enums']['load_status'];
          origin_city: string;
          pending_offers: number;
          pickup_window_end: string;
          pickup_window_start: string;
          quote_status: Database['public']['Enums']['brokered_quote_status'];
          rejected_at: string;
          rejection_reason: string;
          reopened_at: string;
          requested_at: string;
          responsible_id: string;
          revision: number;
          shipper_company_id: string;
          shipper_name: string;
          target_price_cents: number;
          total_count: number;
        }[];
      };
      logistics_manages_holds: { Args: Record<PropertyKey, never>; Returns: boolean };
      logistics_margin_approvals_inbox: {
        Args: { p_limit?: number };
        Returns: {
          amount_cents: number;
          approval_id: string;
          carrier_name: string;
          client_price_cents: number;
          created_at: string;
          decided_at: string;
          decision_note: string;
          destination_city: string;
          load_id: string;
          margin_cents: number;
          min_margin_cents: number;
          offer_id: string;
          origin_city: string;
          requested_by: string;
          requester_name: string;
          shipper_name: string;
          status: string;
        }[];
      };
      logistics_may_invite: { Args: { p_user_id: string }; Returns: boolean };
      logistics_min_margin: { Args: Record<PropertyKey, never>; Returns: number };
      logistics_min_margin_for: { Args: { p_user_id: string }; Returns: number };
      logistics_notice_allowed: {
        Args: { p_type: Database['public']['Enums']['notification_type']; p_user_id: string };
        Returns: boolean;
      };
      logistics_notice_perm: {
        Args: { p_type: Database['public']['Enums']['notification_type'] };
        Returns: string;
      };
      logistics_notice_visible: {
        Args: { p_type: Database['public']['Enums']['notification_type'] };
        Returns: boolean;
      };
      logistics_payment_inbox: {
        Args: Record<PropertyKey, never>;
        Returns: {
          amount_cents: number;
          approved_at: string;
          carrier_company_id: string;
          carrier_invoice_blocker: string;
          carrier_name: string;
          due_on: string;
          fee_cents: number;
          kind: string;
          ledger_id: string;
          requested_at: string;
          trip_id: string;
        }[];
      };
      logistics_post_trip_message: { Args: { p_body: string; p_trip_id: string }; Returns: string };
      logistics_quick_pay_exposure: {
        Args: Record<PropertyKey, never>;
        Returns: {
          exposure_cents: number;
          fee_bps: number;
          limit_cents: number;
        }[];
      };
      logistics_reads_trip: { Args: { p_trip_id: string }; Returns: boolean };
      logistics_reads_trip_chat: { Args: { p_trip_id: string }; Returns: boolean };
      logistics_reads_trips: { Args: Record<PropertyKey, never>; Returns: boolean };
      logistics_recipients: { Args: { p_perm: string }; Returns: string[] };
      logistics_record_freight_payment: {
        Args: {
          p_amount_cents: number;
          p_direction: Database['public']['Enums']['freight_payment_direction'];
          p_note?: string;
          p_paid_on: string;
          p_spei_reference: string;
          p_trip_id: string;
        };
        Returns: string;
      };
      logistics_reject_quick_pay: {
        Args: { p_reason: string; p_trip_id: string };
        Returns: undefined;
      };
      logistics_release_carrier: {
        Args: { p_company_id: string; p_reason?: string };
        Returns: undefined;
      };
      logistics_revert_automatic_approval: {
        Args: { p_document_id: string; p_reason: string };
        Returns: undefined;
      };
      logistics_review_company: {
        Args: { p_company_id: string; p_decision: string; p_notes?: string };
        Returns: Database['public']['Enums']['verification_status'];
      };
      logistics_review_document: {
        Args: {
          p_decision: string;
          p_document_id: string;
          p_expires_at?: string;
          p_notes?: string;
        };
        Returns: Database['public']['Enums']['verification_status'];
      };
      logistics_sat_state: { Args: { p_rfc: string }; Returns: string };
      logistics_set_budget: {
        Args: { p_amount_cents: number; p_kind: string; p_month: string };
        Returns: string;
      };
      logistics_team: {
        Args: Record<PropertyKey, never>;
        Returns: {
          active: boolean;
          created_at: string;
          deactivated_at: string;
          email: string;
          full_name: string;
          min_margin_cents: number;
          permissions: string[];
          phone: string;
          rate_change_limit_cents: number;
          user_id: string;
        }[];
      };
      logistics_trip_coverage: {
        Args: { p_trip_id: string };
        Returns: {
          can_confirm: boolean;
          confirmation_required: boolean;
          confirmed_at: string;
          confirmed_by_name: string;
          declared_value_cents: number;
          document_date: string;
          document_id: string;
          document_source: string;
          insurance_requirements: string;
          requirements_text: string;
          shipper_company_id: string;
        }[];
      };
      logistics_trip_detail: {
        Args: { p_trip_id: string };
        Returns: {
          cancellation_reason: string;
          cancellation_reason_code: Database['public']['Enums']['trip_cancellation_reason'];
          cancelled_at: string;
          carrier_name: string;
          carrier_status: Database['public']['Enums']['verification_status'];
          closed_at: string;
          costs_registered: boolean;
          created_at: string;
          delayed: boolean;
          delivered_at: string;
          delivery_end: string;
          delivery_start: string;
          destination_city: string;
          destination_lat: number;
          destination_lng: number;
          destination_state: string;
          estimated_unload_end_at: string;
          load_id: string;
          operator_name: string;
          origin_city: string;
          origin_lat: number;
          origin_lng: number;
          origin_state: string;
          pickup_end: string;
          pickup_start: string;
          plate: string;
          shipper_name: string;
          started_at: string;
          status: Database['public']['Enums']['trip_status'];
          trip_id: string;
          unit_type: Database['public']['Enums']['unit_type'];
        }[];
      };
      logistics_trip_map: {
        Args: Record<PropertyKey, never>;
        Returns: {
          carrier_name: string;
          delayed: boolean;
          destination_city: string;
          destination_lat: number;
          destination_lng: number;
          last_latitude: number;
          last_located_at: string;
          last_longitude: number;
          open_incidents: number;
          origin_city: string;
          origin_lat: number;
          origin_lng: number;
          plate: string;
          status: Database['public']['Enums']['trip_status'];
          trip_id: string;
        }[];
      };
      logistics_trips: {
        Args: {
          p_delayed?: boolean;
          p_limit?: number;
          p_offset?: number;
          p_search?: string;
          p_statuses?: Database['public']['Enums']['trip_status'][];
          p_with_open_incidents?: boolean;
        };
        Returns: {
          carrier_name: string;
          created_at: string;
          delayed: boolean;
          delivery_end_at: string;
          destination_city: string;
          destination_state: string;
          last_latitude: number;
          last_located_at: string;
          last_longitude: number;
          load_id: string;
          open_incidents: number;
          operator_name: string;
          origin_city: string;
          origin_state: string;
          pickup_at: string;
          plate: string;
          shipper_name: string;
          status: Database['public']['Enums']['trip_status'];
          total_count: number;
          trip_id: string;
          unit_type: Database['public']['Enums']['unit_type'];
        }[];
      };
      logistics_update_expense: {
        Args: {
          p_amount_cents: number;
          p_description: string;
          p_id: string;
          p_kind: string;
          p_paid_on?: string;
          p_spent_on: string;
          p_trip_id?: string;
        };
        Returns: undefined;
      };
      logistics_update_fixed_cost: {
        Args: {
          p_amount_cents: number;
          p_ends_on?: string;
          p_id: string;
          p_kind: string;
          p_name: string;
          p_starts_on: string;
        };
        Returns: undefined;
      };
      logistics_verification_company: { Args: { p_company_id: string }; Returns: Json };
      logistics_verification_company_documents: {
        Args: { p_company_id: string; p_document_id?: string; p_limit?: number; p_offset?: number };
        Returns: Json;
      };
      logistics_verification_queue: { Args: Record<PropertyKey, never>; Returns: Json };
      logistics_verification_queue_companies: {
        Args: { p_limit?: number; p_offset?: number };
        Returns: Json;
      };
      logistics_verification_queue_documents: {
        Args: { p_limit?: number; p_offset?: number };
        Returns: Json;
      };
      make_offer: {
        Args: {
          p_amount_cents: number;
          p_business_unit_id?: string;
          p_conditions?: string;
          p_load_id: string;
          p_published_at?: string;
          p_vehicle_id?: string;
        };
        Returns: string;
      };
      mark_conversation_read: {
        Args: { p_conversation_id: string; p_message_id?: string };
        Returns: undefined;
      };
      mark_notifications_read: { Args: { p_ids?: string[] }; Returns: number };
      mark_trip_settlement_paid: { Args: { p_trip_id: string }; Returns: undefined };
      match_candidates: {
        Args: {
          p_availability_id?: string;
          p_limit?: number;
          p_max_empty_km?: number;
          p_vehicle_id?: string;
        };
        Returns: Database['public']['CompositeTypes']['match_candidate'][];
        SetofOptions: {
          from: '*';
          to: 'match_candidate';
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      match_pairs: {
        Args: {
          p_availability_id?: string;
          p_load_id: string;
          p_max_empty_km: number;
          p_vehicle_id: string;
        };
        Returns: Database['public']['CompositeTypes']['match_candidate'][];
        SetofOptions: {
          from: '*';
          to: 'match_candidate';
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      mobile_app_requirements: { Args: { p_platform: string }; Returns: Json };
      move_client_administration: {
        Args: {
          p_actor: string;
          p_company_id: string;
          p_details: Json;
          p_event: string;
          p_from: string;
          p_to: string;
        };
        Returns: undefined;
      };
      move_operator_to_unit: {
        Args: { p_operator_id: string; p_unit_id: string };
        Returns: undefined;
      };
      move_vehicle_to_unit: {
        Args: { p_unit_id: string; p_vehicle_id: string };
        Returns: undefined;
      };
      normalize_mx_phone: { Args: { p_phone: string }; Returns: string };
      notify_admins: {
        Args: { p_data: Json; p_type: Database['public']['Enums']['notification_type'] };
        Returns: undefined;
      };
      notify_brokered_staff: {
        Args: { p_data: Json; p_type: Database['public']['Enums']['notification_type'] };
        Returns: undefined;
      };
      notify_business_unit_coordinators: {
        Args: {
          p_business_unit_id: string;
          p_data: Json;
          p_type: Database['public']['Enums']['notification_type'];
        };
        Returns: undefined;
      };
      notify_carrier_staff: {
        Args: {
          p_business_unit_id: string;
          p_company_id: string;
          p_data: Json;
          p_type: Database['public']['Enums']['notification_type'];
        };
        Returns: undefined;
      };
      notify_company: {
        Args: {
          p_company_id: string;
          p_data: Json;
          p_role: Database['public']['Enums']['user_role'];
          p_type: Database['public']['Enums']['notification_type'];
        };
        Returns: undefined;
      };
      notify_coverage_pending: {
        Args: { p_since?: string; p_trip_id: string };
        Returns: undefined;
      };
      notify_documents_shared: {
        Args: {
          p_count: number;
          p_trip: Omit<
            Database['public']['Tables']['trips']['Row'],
            Database['public']['Tables']['trips']['ComputedFields']
          >;
        };
        Returns: undefined;
      };
      notify_matches_for_vehicle: { Args: { p_vehicle_id: string }; Returns: undefined };
      notify_route_deviation: {
        Args: {
          p_deviation_id: string;
          p_distance_m: number;
          p_trip: Omit<
            Database['public']['Tables']['trips']['Row'],
            Database['public']['Tables']['trips']['ComputedFields']
          >;
          p_type: Database['public']['Enums']['notification_type'];
        };
        Returns: undefined;
      };
      notify_shipper_cargo_insurance: {
        Args: { p_since?: string; p_trip_id: string };
        Returns: undefined;
      };
      open_internal_share: { Args: { p_token: string }; Returns: Json };
      open_trip_operator_link: { Args: { p_token: string }; Returns: Json };
      operator_expired_requirements: {
        Args: { p_operator_id: string };
        Returns: {
          archived_at: string | null;
          auto_review_eligible: boolean;
          code: string;
          company_type: Database['public']['Enums']['company_type'] | null;
          created_at: string;
          description: string | null;
          id: string;
          is_required: boolean;
          name: string;
          optional_for: Database['public']['Enums']['company_type'][];
          owner_type: Database['public']['Enums']['document_owner_type'];
          requires_expiry: boolean;
          shareable_with_shipper: boolean;
          sort_order: number;
          taxpayer_type: Database['public']['Enums']['taxpayer_type'] | null;
          updated_at: string;
        }[];
        SetofOptions: {
          from: '*';
          to: 'document_requirements';
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      operator_license_current: { Args: { p_operator_id: string }; Returns: boolean };
      operator_missing_requirements: {
        Args: { p_operator_id: string };
        Returns: {
          archived_at: string | null;
          auto_review_eligible: boolean;
          code: string;
          company_type: Database['public']['Enums']['company_type'] | null;
          created_at: string;
          description: string | null;
          id: string;
          is_required: boolean;
          name: string;
          optional_for: Database['public']['Enums']['company_type'][];
          owner_type: Database['public']['Enums']['document_owner_type'];
          requires_expiry: boolean;
          shareable_with_shipper: boolean;
          sort_order: number;
          taxpayer_type: Database['public']['Enums']['taxpayer_type'] | null;
          updated_at: string;
        }[];
        SetofOptions: {
          from: '*';
          to: 'document_requirements';
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      operator_trip_settlement: {
        Args: { p_trip_id: string };
        Returns: {
          issued_at: string;
          lines: Json;
          operator_pay_cents: number;
          paid_at: string;
          status: string;
        }[];
      };
      owner_operator_id: { Args: { p_company_id: string }; Returns: string };
      owner_operator_ready: { Args: { p_company_id: string }; Returns: boolean };
      payload_cents: { Args: { p_key: string; p_payload: Json }; Returns: number };
      phone_login_email: { Args: { p_phone: string }; Returns: string };
      phone_login_taken: { Args: Record<PropertyKey, never>; Returns: boolean };
      phone_verification_required: { Args: Record<PropertyKey, never>; Returns: boolean };
      pipeline_changelog: {
        Args: { p_limit?: number; p_offset?: number };
        Returns: {
          merged_at: string;
          summary: string;
          total: number;
        }[];
      };
      pipeline_recovery_close: {
        Args: {
          p_expected_status: Database['public']['Enums']['pipeline_status'];
          p_expected_updated_at: string;
          p_message: string;
          p_new_status: Database['public']['Enums']['pipeline_status'];
          p_request_id: string;
        };
        Returns: boolean;
      };
      pipeline_transition: {
        Args: {
          p_action: string;
          p_agent: string;
          p_detail?: string;
          p_new_status: Database['public']['Enums']['pipeline_status'];
          p_request_id: string;
        };
        Returns: Json;
      };
      process_document_expiry: { Args: { p_thresholds?: number[] }; Returns: number };
      process_freight_due: { Args: Record<PropertyKey, never>; Returns: number };
      product_event_properties_valid: {
        Args: { p_name: Database['public']['Enums']['product_event_name']; p_properties: Json };
        Returns: boolean;
      };
      public_shared_load: { Args: { p_token: string }; Returns: Json };
      public_shared_trip: { Args: { p_token: string }; Returns: Json };
      publish_load: { Args: { p_load_id: string }; Returns: undefined };
      put_route_distances: { Args: { p_legs: Json }; Returns: undefined };
      put_route_path_service: {
        Args: {
          p_distance_m?: number;
          p_key: string;
          p_polyline: string;
          p_provider?: string;
          p_tolls_cents?: number;
        };
        Returns: undefined;
      };
      rate_limit_hit: {
        Args: {
          p_bucket: string;
          p_max_hits: number;
          p_now?: string;
          p_subject: string;
          p_window_seconds: number;
        };
        Returns: number;
      };
      rate_limit_policy: { Args: { p_bucket: string }; Returns: Record<string, unknown> };
      rate_trip: {
        Args: {
          p_comment?: string;
          p_stars: number;
          p_subject: Database['public']['Enums']['rating_subject'];
          p_subject_id: string;
          p_trip_id: string;
        };
        Returns: string;
      };
      reactivate_client_employee: { Args: { p_user_id: string }; Returns: undefined };
      reactivate_logistics_employee: { Args: { p_user_id: string }; Returns: undefined };
      realtime_channel_allowed: { Args: { p_channel?: string }; Returns: boolean };
      record_freight_invoice_service: {
        Args: {
          p_cfdi_uuid: string;
          p_currency: string;
          p_direction: Database['public']['Enums']['freight_invoice_direction'];
          p_issued_at: string;
          p_issuer_rfc: string;
          p_pdf_path: string;
          p_provider?: string;
          p_receiver_rfc: string;
          p_total_cents: number;
          p_trip_id: string;
          p_user_id: string;
          p_xml_path: string;
        };
        Returns: Json;
      };
      record_location_consent: {
        Args: { p_platform: string; p_policy_version: string };
        Returns: string;
      };
      record_notification_dispatch: { Args: { p_results: Json }; Returns: number };
      record_trip_event: {
        Args: {
          p_accuracy_m?: number;
          p_client_event_id?: string;
          p_estimated_unload_end_at?: string;
          p_event_type: Database['public']['Enums']['trip_event_type'];
          p_latitude?: number;
          p_longitude?: number;
          p_notes?: string;
          p_occurred_at: string;
          p_received_by_name?: string;
          p_trip_id: string;
        };
        Returns: string;
      };
      record_trip_locations: { Args: { p_points: Json; p_trip_id: string }; Returns: number };
      recover_client_administration: {
        Args: {
          p_company_id: string;
          p_expected_principal: string;
          p_identity_verified: boolean;
          p_reason: string;
          p_representation_verified: boolean;
          p_user_id: string;
        };
        Returns: undefined;
      };
      redeem_operator_invitation_service: {
        Args: {
          p_email?: string;
          p_full_name?: string;
          p_phone?: string;
          p_token: string;
          p_user_id: string;
        };
        Returns: {
          kind: Database['public']['Enums']['invitation_kind'];
          operator_id: string;
          profile_id: string;
        }[];
      };
      register_company: { Args: { p_payload: Json }; Returns: string };
      register_push_token: {
        Args: { p_platform: Database['public']['Enums']['push_platform']; p_token: string };
        Returns: undefined;
      };
      register_web_push_subscription: {
        Args: { p_auth: string; p_endpoint: string; p_p256dh: string };
        Returns: undefined;
      };
      registration_business_unit_names: { Args: { p_units: Json }; Returns: string[] };
      reject_brokered_quote: {
        Args: {
          p_client_price_cents: number;
          p_load_id: string;
          p_reason?: string;
          p_revision?: number;
        };
        Returns: undefined;
      };
      reject_offer: { Args: { p_offer_id: string; p_reason?: string }; Returns: undefined };
      release_vehicle: {
        Args: {
          p_available_from: string;
          p_city: string;
          p_latitude: number;
          p_longitude: number;
          p_notes?: string;
          p_state: string;
          p_task_id: string;
        };
        Returns: string;
      };
      remind_cargo_insurance: { Args: Record<PropertyKey, never>; Returns: number };
      remind_stale_trip_locations: { Args: { p_stale_after?: string }; Returns: number };
      remove_company_member: { Args: { p_profile_id: string }; Returns: undefined };
      rename_business_unit: { Args: { p_id: string; p_name: string }; Returns: undefined };
      report_incident: {
        Args: {
          p_client_event_id?: string;
          p_description: string;
          p_kind: Database['public']['Enums']['incident_kind'];
          p_latitude?: number;
          p_longitude?: number;
          p_occurred_at?: string;
          p_trip_id: string;
        };
        Returns: string;
      };
      request_brokered_draft: {
        Args: { p_load_id: string; p_target_price_cents?: number };
        Returns: undefined;
      };
      request_brokered_load: {
        Args: { p_load: Json; p_target_price_cents?: number };
        Returns: string;
      };
      request_company_review: {
        Args: Record<PropertyKey, never>;
        Returns: Database['public']['Enums']['verification_status'];
      };
      request_load_route_path: { Args: { p_load_id: string }; Returns: string };
      request_quick_pay: { Args: { p_fee_bps: number; p_trip_id: string }; Returns: Json };
      request_trip_route_path: {
        Args: { p_trip_id: string };
        Returns: {
          assigned_at: string;
          points: Json;
          provider: string;
          truck: Json;
        }[];
      };
      require_client_recovery_authority: { Args: { p_company_id: string }; Returns: string };
      require_client_team_manager: {
        Args: Record<PropertyKey, never>;
        Returns: {
          active: boolean;
          company_id: string;
          created_at: string;
          deactivated_at: string | null;
          deactivated_by: string | null;
          invitation_id: string | null;
          invited_by: string | null;
          is_principal: boolean;
          password_changed_at: string | null;
          protected_until: string | null;
          updated_at: string;
          user_id: string;
        };
        SetofOptions: {
          from: '*';
          to: 'client_members';
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      require_manager_company_id: { Args: Record<PropertyKey, never>; Returns: string };
      resolve_incident: {
        Args: { p_incident_id: string; p_resolution: string };
        Returns: undefined;
      };
      restore_vehicle_availability: {
        Args: { p_trip_id: string; p_vehicle_id: string };
        Returns: undefined;
      };
      reverse_freight_payment: {
        Args: { p_payment_id: string; p_reason: string };
        Returns: string;
      };
      review_company: {
        Args: { p_company_id: string; p_decision: string; p_notes?: string };
        Returns: Database['public']['Enums']['verification_status'];
      };
      review_document: {
        Args: {
          p_decision: string;
          p_document_id: string;
          p_expires_at?: string;
          p_notes?: string;
        };
        Returns: Database['public']['Enums']['verification_status'];
      };
      revoke_client_employee_invitation: { Args: { p_invitation_id: string }; Returns: undefined };
      revoke_document_share: { Args: { p_share_id: string }; Returns: undefined };
      revoke_invitation: { Args: { p_invitation_id: string }; Returns: undefined };
      revoke_location_consent: { Args: Record<PropertyKey, never>; Returns: number };
      revoke_logistics_company_invitation: {
        Args: { p_invitation_id: string };
        Returns: undefined;
      };
      revoke_logistics_employee_invitation: {
        Args: { p_invitation_id: string };
        Returns: undefined;
      };
      revoke_share_link: { Args: { p_id: string }; Returns: undefined };
      revoke_user_sessions_service: { Args: { p_user_id: string }; Returns: number };
      rfc_is_own_with_check_digit: { Args: { p_rfc: string }; Returns: boolean };
      road_catalog: { Args: Record<PropertyKey, never>; Returns: Json };
      road_crosses_band: {
        Args: { p_enter: string; p_exit: string; p_from: number; p_to: number };
        Returns: boolean;
      };
      road_haversine_km: {
        Args: { p_lat1: number; p_lat2: number; p_lng1: number; p_lng2: number };
        Returns: number;
      };
      road_in_hour_band: {
        Args: { p_from: number; p_hour: number; p_to: number };
        Returns: boolean;
      };
      road_route_end_matches: {
        Args: {
          p_city: string;
          p_lat: number;
          p_lng: number;
          p_load_city: string;
          p_location: unknown;
        };
        Returns: boolean;
      };
      route_deviation_streak: { Args: Record<PropertyKey, never>; Returns: number };
      route_deviation_threshold_m: { Args: { p_source: string }; Returns: number };
      save_load_private_details: {
        Args: { p_load_id: string; p_payload: Json; p_price_cents: number };
        Returns: undefined;
      };
      save_trip_settlement_draft: {
        Args: { p_income_cents?: number; p_lines: Json; p_trip_id: string };
        Returns: string;
      };
      send_message: {
        Args: {
          p_attachments?: Json;
          p_body?: string;
          p_client_message_id?: string;
          p_conversation_id: string;
        };
        Returns: string;
      };
      set_carrier_road_preference: {
        Args: {
          p_carrier_route_id?: string;
          p_preference?: Database['public']['Enums']['road_preference'];
          p_segment_id: string;
        };
        Returns: string;
      };
      set_client_employee_permissions: {
        Args: { p_perms: string[]; p_user_id: string };
        Returns: undefined;
      };
      set_coordinator_units: {
        Args: { p_profile_id: string; p_unit_ids: string[] };
        Returns: undefined;
      };
      set_estimated_unload_end: {
        Args: {
          p_client_event_id?: string;
          p_estimated_unload_end_at: string;
          p_occurred_at?: string;
          p_trip_id: string;
        };
        Returns: string;
      };
      set_logistics_employee_limits: {
        Args: { p_min_margin_cents?: number; p_rate_change_limit_cents: number; p_user_id: string };
        Returns: undefined;
      };
      set_logistics_employee_permissions: {
        Args: { p_perms: string[]; p_user_id: string };
        Returns: undefined;
      };
      set_logistics_min_margin: { Args: { p_min_margin_cents: number }; Returns: undefined };
      set_provider_status: {
        Args: {
          p_carrier_company_id: string;
          p_notes?: string;
          p_status: Database['public']['Enums']['provider_status'];
        };
        Returns: Database['public']['Enums']['provider_status'];
      };
      set_trip_vehicle_availability: {
        Args: {
          p_from: string;
          p_trip: Omit<
            Database['public']['Tables']['trips']['Row'],
            Database['public']['Tables']['trips']['ComputedFields']
          >;
        };
        Returns: undefined;
      };
      set_vehicle_availability: {
        Args: {
          p_available_from: string;
          p_city: string;
          p_latitude: number;
          p_longitude: number;
          p_state: string;
          p_vehicle_id: string;
        };
        Returns: string;
      };
      share_link_by_token: {
        Args: { p_kind: Database['public']['Enums']['share_link_kind']; p_token: string };
        Returns: {
          company_id: string;
          created_at: string;
          created_by: string | null;
          expires_at: string;
          id: string;
          kind: Database['public']['Enums']['share_link_kind'];
          last_viewed_at: string | null;
          load_id: string | null;
          operator_id: string | null;
          revoked_at: string | null;
          token_hash: string;
          trip_id: string | null;
          view_count: number;
        };
        SetofOptions: {
          from: '*';
          to: 'share_links';
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      share_link_public_load: {
        Args: {
          p_load: Omit<
            Database['public']['Tables']['loads']['Row'],
            Database['public']['Tables']['loads']['ComputedFields']
          >;
        };
        Returns: Json;
      };
      share_link_record_view: { Args: { p_id: string }; Returns: undefined };
      shipper_freight_ledger: {
        Args: Record<PropertyKey, never>;
        Returns: {
          amount_cents: number;
          delivered_at: string;
          destination_city: string;
          due_on: string;
          ledger_id: string;
          load_id: string;
          origin_city: string;
          paid_cents: number;
          payments: Json;
          pending_cents: number;
          status: Database['public']['Enums']['freight_client_status'];
          terms_days: number;
          trip_created_at: string;
          trip_id: string;
          trip_status: Database['public']['Enums']['trip_status'];
        }[];
      };
      shipper_trip_parties: {
        Args: { p_trip_ids: string[] };
        Returns: {
          carrier_legal_name: string;
          carrier_status: Database['public']['Enums']['verification_status'];
          operator_name: string;
          plate: string;
          trip_id: string;
          unit_type: Database['public']['Enums']['unit_type'];
        }[];
      };
      site_dwell_estimate: {
        Args: {
          p_at?: string;
          p_lat: number;
          p_lng: number;
          p_shipper_company_id?: string;
          p_stop: Database['public']['Enums']['trip_stop'];
        };
        Returns: {
          basis: string;
          handling_median_minutes: number;
          handling_p75_minutes: number;
          sample_size: number;
          total_median_minutes: number;
          total_p75_minutes: number;
          wait_median_minutes: number;
          wait_p75_minutes: number;
        }[];
      };
      site_dwell_stats: {
        Args: {
          p_all: boolean;
          p_at: string;
          p_carrier_viewer: string;
          p_lat: number;
          p_lng: number;
          p_shipper_company_id: string;
          p_shipper_viewer: string;
          p_stop: Database['public']['Enums']['trip_stop'];
        };
        Returns: {
          basis: string;
          handling_median_minutes: number;
          handling_p75_minutes: number;
          sample_size: number;
          total_median_minutes: number;
          total_p75_minutes: number;
          wait_median_minutes: number;
          wait_p75_minutes: number;
        }[];
      };
      staff_rating_summaries: {
        Args: Record<PropertyKey, never>;
        Returns: {
          average: number;
          ratings: number;
          subject: Database['public']['Enums']['rating_subject'];
          subject_id: string;
          subject_name: string;
        }[];
      };
      staff_role_for_company_type: {
        Args: { p_type: Database['public']['Enums']['company_type'] };
        Returns: Database['public']['Enums']['user_role'];
      };
      storage_object_access: {
        Args: { p_bucket: string; p_name: string; p_operation: string };
        Returns: Json;
      };
      storage_register_object_service: {
        Args: {
          p_bucket: string;
          p_etag: string;
          p_mimetype: string;
          p_name: string;
          p_owner: string;
          p_size: number;
        };
        Returns: string;
      };
      store_trip_route_path_service: {
        Args: {
          p_assigned_at: string;
          p_distance_m?: number;
          p_polyline: string;
          p_provider?: string;
          p_tolls_at?: string;
          p_tolls_cents?: number;
          p_trip_id: string;
          p_truck?: Json;
        };
        Returns: boolean;
      };
      submit_document: {
        Args: {
          p_expires_at?: string;
          p_file_name?: string;
          p_owner_id: string;
          p_owner_type: Database['public']['Enums']['document_owner_type'];
          p_requirement_id: string;
          p_storage_path: string;
        };
        Returns: string;
      };
      sync_load_negotiation_status: { Args: { p_load_id: string }; Returns: undefined };
      sync_trip_document_shares: {
        Args: {
          p_trip: Omit<
            Database['public']['Tables']['trips']['Row'],
            Database['public']['Tables']['trips']['ComputedFields']
          >;
        };
        Returns: number;
      };
      taxpayer_type_for_rfc: {
        Args: { p_rfc: string };
        Returns: Database['public']['Enums']['taxpayer_type'];
      };
      track_product_event: {
        Args: {
          p_load_id?: string;
          p_name: Database['public']['Enums']['product_event_name'];
          p_properties?: Json;
        };
        Returns: undefined;
      };
      transfer_client_administration: { Args: { p_user_id: string }; Returns: undefined };
      trip_backhaul: {
        Args: { p_trip_id: string };
        Returns: {
          available_from: string;
        }[];
      };
      trip_cargo_insurance: {
        Args: { p_trip_id: string };
        Returns: {
          annual_policy_approved_at: string;
          annual_policy_expires_at: string;
          blocks_departure: boolean;
          confirmation_required: boolean;
          confirmed_at: string;
          required: boolean;
          trip_policy_at: string;
        }[];
      };
      trip_cargo_insured: { Args: { p_trip_id: string }; Returns: boolean };
      trip_chat_supervised: { Args: { p_conversation_id: string }; Returns: boolean };
      trip_checklist: {
        Args: { p_trip_id: string };
        Returns: {
          code: string;
          done_at: string;
          required: boolean;
          responsible: string;
          stage: string;
        }[];
      };
      trip_coordinator_ids: { Args: { p_trip_id: string }; Returns: string[] };
      trip_coverage_confirmed_at: { Args: { p_at?: string; p_trip_id: string }; Returns: string };
      trip_coverage_required: { Args: { p_trip_id: string }; Returns: boolean };
      trip_document_object_readable: {
        Args: { p_name: string; p_owner_id: string };
        Returns: boolean;
      };
      trip_document_readable: {
        Args: {
          p_kind: Database['public']['Enums']['trip_document_kind'];
          p_trip_id: string;
          p_uploaded_by: string;
        };
        Returns: boolean;
      };
      trip_end_estimate: {
        Args: { p_shipper_view?: boolean; p_trip_id: string };
        Returns: {
          arrival_at: string;
          basis: string;
          ends_at: string;
          sample_size: number;
          source: string;
        }[];
      };
      trip_estimated_end: {
        Args: { p_trip_id: string };
        Returns: {
          arrival_at: string;
          basis: string;
          ends_at: string;
          sample_size: number;
          source: string;
        }[];
      };
      trip_event_transition: {
        Args: { p_event: Database['public']['Enums']['trip_event_type'] };
        Returns: Record<string, unknown>;
      };
      trip_evidence_missing: {
        Args: { p_stage: Database['public']['Enums']['evidence_stage']; p_trip_id: string };
        Returns: number;
      };
      trip_in_operator_hands: {
        Args: { p_status: Database['public']['Enums']['trip_status'] };
        Returns: boolean;
      };
      trip_is_active: {
        Args: { p_status: Database['public']['Enums']['trip_status'] };
        Returns: boolean;
      };
      trip_load_details: {
        Args: { p_trip_id: string };
        Returns: {
          manager_notes: string;
          requirements_text: string;
        }[];
      };
      trip_operator_link_issuable: {
        Args: { p_status: Database['public']['Enums']['trip_status'] };
        Returns: boolean;
      };
      trip_point_locations: {
        Args: { p_trip_id: string };
        Returns: {
          accuracy_m: number;
          latitude: number;
          longitude: number;
          occurred_at: string;
          record_id: string;
          source: string;
        }[];
      };
      trip_rating_options: {
        Args: { p_trip_id: string };
        Returns: {
          can_rate: boolean;
          comment: string;
          rated_at: string;
          stars: number;
          subject: Database['public']['Enums']['rating_subject'];
          subject_id: string;
          subject_name: string;
        }[];
      };
      trip_route_approximate_line: {
        Args: { p_load_id: string; p_segments: Json };
        Returns: unknown;
      };
      trip_route_direct_segments: {
        Args: {
          p_km: number;
          p_load: Omit<
            Database['public']['Tables']['loads']['Row'],
            Database['public']['Tables']['loads']['ComputedFields']
          >;
          p_tolls_cents: number;
          p_trip_id: string;
        };
        Returns: Json;
      };
      trip_route_mandatory: {
        Args: { p_catalog_corridor_id: string; p_path_source: string };
        Returns: boolean;
      };
      trip_route_path: { Args: { p_segments: Json }; Returns: Json };
      trip_route_plan: {
        Args: { p_carrier_company_id: string; p_load_id: string; p_vehicle_id: string };
        Returns: {
          corridor_code: string;
          corridor_id: string;
          corridor_name: string;
          distance_km: number;
          reversed: boolean;
          segments: Json;
          toll_class: Database['public']['Enums']['toll_vehicle_class'];
          tolls_cents: number;
          tolls_missing: boolean;
        }[];
      };
      trip_route_store: {
        Args: {
          p_operator_changed: boolean;
          p_trip: Omit<
            Database['public']['Tables']['trips']['Row'],
            Database['public']['Tables']['trips']['ComputedFields']
          >;
          p_vehicle_id: string;
        };
        Returns: undefined;
      };
      trip_route_truck: { Args: { p_trip_id: string }; Returns: Json };
      trip_route_watch_reset: { Args: { p_trip_id: string }; Returns: undefined };
      trip_shareable_documents: {
        Args: {
          p_trip: Omit<
            Database['public']['Tables']['trips']['Row'],
            Database['public']['Tables']['trips']['ComputedFields']
          >;
        };
        Returns: {
          document_id: string;
          owner_id: string;
          owner_type: Database['public']['Enums']['document_owner_type'];
        }[];
      };
      trip_shared_documents: {
        Args: { p_trip_id: string };
        Returns: {
          active: boolean;
          expires_at: string;
          granted_at: string;
          granted_reason: Database['public']['Enums']['document_share_reason'];
          mime_type: string;
          owner_label: string;
          owner_type: Database['public']['Enums']['document_owner_type'];
          requirement_code: string;
          requirement_name: string;
          revoked_at: string;
          revoked_reason: Database['public']['Enums']['document_share_revoke_reason'];
          share_id: string;
        }[];
      };
      unit_may_take_load: {
        Args: { p_company_id: string; p_load_id: string; p_vehicle_id: string };
        Returns: boolean;
      };
      unregister_push_token: { Args: { p_token: string }; Returns: undefined };
      unregister_web_push_subscription: {
        Args: { p_auth: string; p_endpoint: string };
        Returns: undefined;
      };
      update_load: { Args: { p_load: Json; p_load_id: string }; Returns: undefined };
      upsert_trip_expense: {
        Args: {
          p_amount_cents: number;
          p_category: string;
          p_id?: string;
          p_note?: string;
          p_trip_id: string;
        };
        Returns: string;
      };
      vehicle_committed_elsewhere: {
        Args: { p_trip_id: string; p_vehicle_id: string };
        Returns: boolean;
      };
      vehicle_committing_trip: {
        Args: { p_trip_id: string; p_vehicle_id: string };
        Returns: string;
      };
      vehicle_expired_requirements: {
        Args: { p_vehicle_id: string };
        Returns: {
          archived_at: string | null;
          auto_review_eligible: boolean;
          code: string;
          company_type: Database['public']['Enums']['company_type'] | null;
          created_at: string;
          description: string | null;
          id: string;
          is_required: boolean;
          name: string;
          optional_for: Database['public']['Enums']['company_type'][];
          owner_type: Database['public']['Enums']['document_owner_type'];
          requires_expiry: boolean;
          shareable_with_shipper: boolean;
          sort_order: number;
          taxpayer_type: Database['public']['Enums']['taxpayer_type'] | null;
          updated_at: string;
        }[];
        SetofOptions: {
          from: '*';
          to: 'document_requirements';
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      vehicle_label: { Args: { p_vehicle_id: string }; Returns: string };
      vehicle_missing_requirements: {
        Args: { p_vehicle_id: string };
        Returns: {
          archived_at: string | null;
          auto_review_eligible: boolean;
          code: string;
          company_type: Database['public']['Enums']['company_type'] | null;
          created_at: string;
          description: string | null;
          id: string;
          is_required: boolean;
          name: string;
          optional_for: Database['public']['Enums']['company_type'][];
          owner_type: Database['public']['Enums']['document_owner_type'];
          requires_expiry: boolean;
          shareable_with_shipper: boolean;
          sort_order: number;
          taxpayer_type: Database['public']['Enums']['taxpayer_type'] | null;
          updated_at: string;
        }[];
        SetofOptions: {
          from: '*';
          to: 'document_requirements';
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      vehicle_pending_release: { Args: { p_vehicle_id: string }; Returns: boolean };
      vehicle_release_context: {
        Args: { p_task_id: string };
        Returns: {
          created_at: string;
          destination_city: string;
          destination_lat: number;
          destination_lng: number;
          destination_state: string;
          last_known_at: string;
          last_latitude: number;
          last_longitude: number;
          origin_city: string;
          origin_lat: number;
          origin_lng: number;
          origin_state: string;
          status: Database['public']['Enums']['release_task_status'];
          task_id: string;
          trip_id: string;
          vehicle_id: string;
        }[];
      };
      vehicle_toll_class: {
        Args: { p_vehicle_id: string };
        Returns: Database['public']['Enums']['toll_vehicle_class'];
      };
      vehicle_trip_chain_end: {
        Args: { p_vehicle_id: string };
        Returns: {
          available_from: string;
          load_id: string;
        }[];
      };
      withdraw_offer: { Args: { p_offer_id: string }; Returns: undefined };
    };
    Enums: {
      availability_source: 'manual' | 'trip_estimate' | 'release';
      brokered_quote_status: 'requested' | 'quoted' | 'approved' | 'rejected';
      cargo_type:
        | 'general'
        | 'palletized'
        | 'perishable'
        | 'dry_bulk'
        | 'liquid_bulk'
        | 'hazardous'
        | 'oversized'
        | 'containerized'
        | 'vehicles'
        | 'construction_materials'
        | 'livestock';
      company_type: 'shipper' | 'carrier';
      conversation_kind: 'negotiation' | 'trip' | 'trip_internal';
      document_owner_type: 'company' | 'vehicle' | 'operator';
      document_review_source: 'manual' | 'automatic';
      document_share_reason: 'offer_accepted' | 'trip_assigned';
      document_share_revoke_reason:
        'trip_closed' | 'trip_cancelled' | 'reassigned' | 'document_replaced' | 'manager_revoked';
      evidence_stage: 'pickup' | 'delivery' | 'incident';
      freight_carrier_status:
        'pending' | 'on_hold' | 'quick_pay_requested' | 'scheduled' | 'paid' | 'cancelled';
      freight_client_status:
        'pending' | 'invoiced' | 'paid' | 'overdue' | 'written_off' | 'cancelled';
      freight_invoice_direction: 'fulmis_to_client' | 'carrier_to_fulmis';
      freight_invoice_validation: 'validated' | 'unvalidated';
      freight_payment_direction: 'client_to_fulmis' | 'fulmis_to_carrier';
      incident_kind:
        | 'delay'
        | 'mechanical_failure'
        | 'accident'
        | 'cargo_damage'
        | 'theft'
        | 'road_blockade'
        | 'other';
      incident_status: 'open' | 'resolved';
      invitation_kind:
        | 'coordinator'
        | 'operator'
        | 'operator_access_reset'
        | 'logistics_employee'
        | 'client_company'
        | 'carrier_company'
        | 'client_employee';
      license_type: 'B' | 'C' | 'E';
      load_status:
        | 'draft'
        | 'published'
        | 'negotiating'
        | 'contracted'
        | 'in_progress'
        | 'completed'
        | 'cancelled'
        | 'expired';
      notification_type:
        | 'load_match'
        | 'offer_received'
        | 'counter_offer_received'
        | 'offer_accepted'
        | 'trip_assigned'
        | 'trip_status_changed'
        | 'document_approved'
        | 'document_rejected'
        | 'document_expiring'
        | 'trip_location_stale'
        | 'trip_unassigned'
        | 'documents_shared'
        | 'provider_status_changed'
        | 'trip_document_added'
        | 'vehicle_release_pending'
        | 'vehicle_released'
        | 'internal_message'
        | 'chat_message'
        | 'cargo_insurance_missing'
        | 'freight_payment_received'
        | 'freight_overdue'
        | 'freight_on_hold'
        | 'backhaul_suggestions'
        | 'brokered_load_requested'
        | 'brokered_load_quoted'
        | 'brokered_load_contracted'
        | 'quick_pay_requested'
        | 'quick_pay_approved'
        | 'quick_pay_rejected'
        | 'company_approved'
        | 'company_rejected'
        | 'trip_route_deviation'
        | 'trip_route_resumed'
        | 'brokered_quote_approved'
        | 'trip_confirmed_logistics'
        | 'incident_reported'
        | 'brokered_quote_rejected'
        | 'margin_approval_requested'
        | 'margin_approval_decided'
        | 'verification_pending'
        | 'correction_requested'
        | 'coverage_confirmation_pending'
        | 'client_admin_transferred'
        | 'brokered_load_changed'
        | 'load_changed'
        | 'freight_payment_reversed';
      offer_side: 'shipper' | 'carrier';
      offer_status: 'pending' | 'accepted' | 'rejected' | 'countered' | 'withdrawn' | 'expired';
      pipeline_status:
        | 'pending'
        | 'planning'
        | 'planned'
        | 'coding'
        | 'coded'
        | 'reviewing'
        | 'fixing'
        | 'approved'
        | 'notified'
        | 'merged'
        | 'rejected'
        | 'cancelled';
      product_event_name: 'recommendations_viewed' | 'recommendation_opened' | 'offer_submitted';
      provider_status: 'approved' | 'rejected' | 'revoked';
      push_platform: 'ios' | 'android';
      rating_subject: 'carrier' | 'coordinator' | 'operator';
      release_task_status: 'pending' | 'released';
      road_data_status: 'estimated' | 'verified';
      road_preference: 'prefer' | 'avoid';
      road_risk_level: 'low' | 'medium' | 'high';
      share_link_kind: 'load_internal' | 'load_public' | 'trip_tracking_public' | 'trip_operator';
      special_requirement:
        | 'temperature_control'
        | 'hazmat_permit'
        | 'liftgate'
        | 'tarp'
        | 'cargo_securing'
        | 'security_escort'
        | 'team_drivers'
        | 'extended_cargo_insurance'
        | 'loading_crew';
      subscription_audience: 'fleet' | 'owner_operator';
      subscription_status: 'pilot_free' | 'active' | 'past_due' | 'canceled' | 'none';
      taxpayer_type: 'moral' | 'fisica';
      toll_vehicle_class: 'c2' | 'c3' | 'c4' | 'c5' | 'c6' | 'c7' | 'c8' | 'c9';
      trip_cancellation_reason:
        | 'shipper_request'
        | 'carrier_request'
        | 'mechanical_failure'
        | 'accident'
        | 'cargo_issue'
        | 'documentation'
        | 'other';
      trip_cancellation_side: 'shipper' | 'carrier' | 'admin';
      trip_document_kind: 'service_order' | 'carta_porte' | 'invoice' | 'cargo_insurance' | 'other';
      trip_document_stage: 'before_departure' | 'billing';
      trip_event_type:
        | 'created'
        | 'assigned'
        | 'departed'
        | 'arrived_at_pickup'
        | 'loading_started'
        | 'loading_finished'
        | 'arrived_at_delivery'
        | 'unloading_started'
        | 'unloading_finished'
        | 'delivery_confirmed'
        | 'cancelled'
        | 'unload_estimate_updated'
        | 'incident_reported'
        | 'incident_resolved';
      trip_status:
        | 'pending_assignment'
        | 'assigned'
        | 'en_route_to_pickup'
        | 'at_pickup'
        | 'loading'
        | 'in_transit'
        | 'at_delivery'
        | 'unloading'
        | 'delivered'
        | 'closed'
        | 'cancelled';
      trip_stop: 'pickup' | 'delivery';
      truck_type: 'fifth_wheel' | 'torton' | 'rabon' | 'pickup_3_5t' | 'other';
      unit_type:
        | 'dry_van'
        | 'refrigerated'
        | 'flatbed'
        | 'lowboy'
        | 'hopper'
        | 'tanker'
        | 'container_chassis'
        | 'cage'
        | 'stake_bed'
        | 'torton'
        | 'rabon'
        | 'pickup_3_5t';
      user_role:
        | 'shipper'
        | 'manager'
        | 'coordinator'
        | 'operator'
        | 'admin'
        | 'logistics'
        | 'logistics_employee';
      vehicle_kind: 'tractor' | 'rigid' | 'trailer';
      verification_status:
        | 'pending_review'
        | 'approved'
        | 'rejected'
        | 'expired'
        | 'suspended'
        | 'correction_requested';
    };
    CompositeTypes: {
      match_candidate: {
        load_id: string | null;
        company_id: string | null;
        vehicle_id: string | null;
        availability_id: string | null;
        start_city: string | null;
        start_state: string | null;
        start_lat: number | null;
        start_lng: number | null;
        available_from: string | null;
        is_return_trip: boolean | null;
        origin_city: string | null;
        origin_state: string | null;
        origin_lat: number | null;
        origin_lng: number | null;
        destination_city: string | null;
        destination_state: string | null;
        destination_lat: number | null;
        destination_lng: number | null;
        pickup_window_start: string | null;
        pickup_window_end: string | null;
        unit_type: Database['public']['Enums']['unit_type'] | null;
        weight_kg: number | null;
        proposed_price_cents: number | null;
        empty_km: number | null;
        home_distance_km: number | null;
        route_origin_city: string | null;
        route_destination_city: string | null;
      };
    };
  };
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, 'public'>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    ? (DefaultSchema['Tables'] & DefaultSchema['Views'])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema['Enums'] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums']
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums'][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema['Enums']
    ? DefaultSchema['Enums'][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema['CompositeTypes'] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes']
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes'][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema['CompositeTypes']
    ? DefaultSchema['CompositeTypes'][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {
      availability_source: ['manual', 'trip_estimate', 'release'],
      brokered_quote_status: ['requested', 'quoted', 'approved', 'rejected'],
      cargo_type: [
        'general',
        'palletized',
        'perishable',
        'dry_bulk',
        'liquid_bulk',
        'hazardous',
        'oversized',
        'containerized',
        'vehicles',
        'construction_materials',
        'livestock',
      ],
      company_type: ['shipper', 'carrier'],
      conversation_kind: ['negotiation', 'trip', 'trip_internal'],
      document_owner_type: ['company', 'vehicle', 'operator'],
      document_review_source: ['manual', 'automatic'],
      document_share_reason: ['offer_accepted', 'trip_assigned'],
      document_share_revoke_reason: [
        'trip_closed',
        'trip_cancelled',
        'reassigned',
        'document_replaced',
        'manager_revoked',
      ],
      evidence_stage: ['pickup', 'delivery', 'incident'],
      freight_carrier_status: [
        'pending',
        'on_hold',
        'quick_pay_requested',
        'scheduled',
        'paid',
        'cancelled',
      ],
      freight_client_status: ['pending', 'invoiced', 'paid', 'overdue', 'written_off', 'cancelled'],
      freight_invoice_direction: ['fulmis_to_client', 'carrier_to_fulmis'],
      freight_invoice_validation: ['validated', 'unvalidated'],
      freight_payment_direction: ['client_to_fulmis', 'fulmis_to_carrier'],
      incident_kind: [
        'delay',
        'mechanical_failure',
        'accident',
        'cargo_damage',
        'theft',
        'road_blockade',
        'other',
      ],
      incident_status: ['open', 'resolved'],
      invitation_kind: [
        'coordinator',
        'operator',
        'operator_access_reset',
        'logistics_employee',
        'client_company',
        'carrier_company',
        'client_employee',
      ],
      license_type: ['B', 'C', 'E'],
      load_status: [
        'draft',
        'published',
        'negotiating',
        'contracted',
        'in_progress',
        'completed',
        'cancelled',
        'expired',
      ],
      notification_type: [
        'load_match',
        'offer_received',
        'counter_offer_received',
        'offer_accepted',
        'trip_assigned',
        'trip_status_changed',
        'document_approved',
        'document_rejected',
        'document_expiring',
        'trip_location_stale',
        'trip_unassigned',
        'documents_shared',
        'provider_status_changed',
        'trip_document_added',
        'vehicle_release_pending',
        'vehicle_released',
        'internal_message',
        'chat_message',
        'cargo_insurance_missing',
        'freight_payment_received',
        'freight_overdue',
        'freight_on_hold',
        'backhaul_suggestions',
        'brokered_load_requested',
        'brokered_load_quoted',
        'brokered_load_contracted',
        'quick_pay_requested',
        'quick_pay_approved',
        'quick_pay_rejected',
        'company_approved',
        'company_rejected',
        'trip_route_deviation',
        'trip_route_resumed',
        'brokered_quote_approved',
        'trip_confirmed_logistics',
        'incident_reported',
        'brokered_quote_rejected',
        'margin_approval_requested',
        'margin_approval_decided',
        'verification_pending',
        'correction_requested',
        'coverage_confirmation_pending',
        'client_admin_transferred',
        'brokered_load_changed',
        'load_changed',
        'freight_payment_reversed',
      ],
      offer_side: ['shipper', 'carrier'],
      offer_status: ['pending', 'accepted', 'rejected', 'countered', 'withdrawn', 'expired'],
      pipeline_status: [
        'pending',
        'planning',
        'planned',
        'coding',
        'coded',
        'reviewing',
        'fixing',
        'approved',
        'notified',
        'merged',
        'rejected',
        'cancelled',
      ],
      product_event_name: ['recommendations_viewed', 'recommendation_opened', 'offer_submitted'],
      provider_status: ['approved', 'rejected', 'revoked'],
      push_platform: ['ios', 'android'],
      rating_subject: ['carrier', 'coordinator', 'operator'],
      release_task_status: ['pending', 'released'],
      road_data_status: ['estimated', 'verified'],
      road_preference: ['prefer', 'avoid'],
      road_risk_level: ['low', 'medium', 'high'],
      share_link_kind: ['load_internal', 'load_public', 'trip_tracking_public', 'trip_operator'],
      special_requirement: [
        'temperature_control',
        'hazmat_permit',
        'liftgate',
        'tarp',
        'cargo_securing',
        'security_escort',
        'team_drivers',
        'extended_cargo_insurance',
        'loading_crew',
      ],
      subscription_audience: ['fleet', 'owner_operator'],
      subscription_status: ['pilot_free', 'active', 'past_due', 'canceled', 'none'],
      taxpayer_type: ['moral', 'fisica'],
      toll_vehicle_class: ['c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9'],
      trip_cancellation_reason: [
        'shipper_request',
        'carrier_request',
        'mechanical_failure',
        'accident',
        'cargo_issue',
        'documentation',
        'other',
      ],
      trip_cancellation_side: ['shipper', 'carrier', 'admin'],
      trip_document_kind: ['service_order', 'carta_porte', 'invoice', 'cargo_insurance', 'other'],
      trip_document_stage: ['before_departure', 'billing'],
      trip_event_type: [
        'created',
        'assigned',
        'departed',
        'arrived_at_pickup',
        'loading_started',
        'loading_finished',
        'arrived_at_delivery',
        'unloading_started',
        'unloading_finished',
        'delivery_confirmed',
        'cancelled',
        'unload_estimate_updated',
        'incident_reported',
        'incident_resolved',
      ],
      trip_status: [
        'pending_assignment',
        'assigned',
        'en_route_to_pickup',
        'at_pickup',
        'loading',
        'in_transit',
        'at_delivery',
        'unloading',
        'delivered',
        'closed',
        'cancelled',
      ],
      trip_stop: ['pickup', 'delivery'],
      truck_type: ['fifth_wheel', 'torton', 'rabon', 'pickup_3_5t', 'other'],
      unit_type: [
        'dry_van',
        'refrigerated',
        'flatbed',
        'lowboy',
        'hopper',
        'tanker',
        'container_chassis',
        'cage',
        'stake_bed',
        'torton',
        'rabon',
        'pickup_3_5t',
      ],
      user_role: [
        'shipper',
        'manager',
        'coordinator',
        'operator',
        'admin',
        'logistics',
        'logistics_employee',
      ],
      vehicle_kind: ['tractor', 'rigid', 'trailer'],
      verification_status: [
        'pending_review',
        'approved',
        'rejected',
        'expired',
        'suspended',
        'correction_requested',
      ],
    },
  },
} as const;

export type SourceType = "meta_ad_library" | "instagram" | "manual";
export type MediaType = "video" | "image" | "carousel";
export type DisplayFormat = "VIDEO" | "IMAGE" | "DCO" | "CAROUSEL" | "OTHER";
export type MarketCode = "DK" | "US" | "EU" | "GLOBAL";
export type AdStatus = "processing" | "pending_ai" | "ready" | "failed";

export interface ScriptBreakdown {
  hook: string;
  body: string;
  social_proof: string;
  cta: string;
}

export type AdCreativeFormat =
  | "UGC"
  | "AI UGC"
  | "AI Drama"
  | "Cartoon"
  | "Pixar / 3D Animation"
  | "Claymation"
  | "Realistic AI"
  | "Founder Ad"
  | "Offer Ad"
  | "Product Demo"
  | "Before & After"
  | "Us vs Them"
  | "Testimonial"
  | "Podcast / Interview"
  | "Skit / Comedy"
  | "Editorial Static"
  | "Listicle"
  | "Unboxing";

export type AdFunnelStage = "TOF" | "MOF" | "BOF";

export type AdAwarenessLevel =
  | "Unaware"
  | "Problem Aware"
  | "Solution Aware"
  | "Product Aware"
  | "Most Aware";

export type AdAiGeneratedFlag = "yes" | "no" | "uncertain";

export type AdSeasonalSale =
  | "Black Friday"
  | "Cyber Monday"
  | "Christmas Sale"
  | "New Year Sale"
  | "Valentine's Day"
  | "Easter Sale"
  | "Mother's Day"
  | "Father's Day"
  | "Spring Sale"
  | "Summer Sale"
  | "Back to School"
  | "Fall / Autumn Sale"
  | "Halloween"
  | "Singles' Day"
  | "Winter Sale"
  | "Seasonal Sale";

export interface AdAiAnalysis {
  scores: {
    curiosity: number;     // 0-100
    empowerment: number;   // 0-100
    achievement: number;   // 0-100
    fear: number;          // 0-100
    urgency: number;       // 0-100
    nurturance: number;    // 0-100
  };
  content_style: string;   // e.g. "Product Demonstration", "UGC Testimonial", etc.
  creative_format?: AdCreativeFormat | string;
  visual_style?: string[]; // e.g. ["claymation", "stop-motion", "ai-generated"]
  is_ai_generated?: AdAiGeneratedFlag;
  funnel_stage?: AdFunnelStage;
  awareness_level?: AdAwarenessLevel;
  seasonal_sale?: AdSeasonalSale | null;
  scene_description?: string; // 2-3 literal sentences describing visual content/actions
  visual_tags?: string[];     // 6-12 lowercase searchable keywords
  creative_target: string;    // e.g. "Women curious about teeth whitening"
  persona: {
    age_range: string;     // e.g. "25-50"
    gender: "Woman" | "Man" | "All";
    summary: string;
  };
  hook_type: string;       // e.g. "Curiosity gap", "Before/after", "Problem/solution"
  visual_hook: string;     // 1-sentence description of opening visual
  semantic_summary: string;// 2-sentence search-optimized summary
  key_takeaways: string[]; // 3 concise actionable takeaways
  model: string;
  analyzed_at: string;
}

export interface CountryShare {
  code: string;
  flag: string;
  pct: number;
}

export interface AgeGenderReachRow {
  age_range: string;
  male: number;
  female: number;
  unknown: number;
}

export interface CountryReachBreakdown {
  country: string;
  total_reach: number;
  age_gender_breakdowns: AgeGenderReachRow[];
}

export interface CarouselCard {
  media_type: "video" | "image";
  media_url: string;
  thumbnail_url: string;
  headline?: string;
  body?: string;
  link_description?: string;
  cta_text?: string;
  landing_page_url?: string;
}

export interface AdVersion {
  media_type: "video" | "image";
  media_url: string;
  thumbnail_url: string;
  headline?: string;
  body?: string;
  link_description?: string;
  cta_text?: string;
  landing_page_url?: string;
}

export interface TrafficPoint {
  label: string;
  visits: number;
}

export interface AdsTimelinePoint {
  label: string;
  count: number;
  dateIso: string;
}

export interface ProductPreview {
  id?: string;
  title: string;
  handle?: string;
  price?: string;
  compare_at_price?: string;
  currency?: string;
  image_url?: string;
  url?: string;
  created_at?: string;
  product_type?: string;
  vendor?: string;
  review_count?: number;
  effective_aov?: number;
  bundle_tiers?: Array<{
    label: string;
    price: number;
    is_default?: boolean;
  }>;
}

export interface DiscoveredLandingPage {
  path: string;
  url: string;
  title?: string;
  kind: "Advertorial" | "Listicle" | "Quiz" | "Offer / LP";
  lastmod?: string;
}

export interface Brand {
  id: string;
  name: string;
  handle: string;
  avatar_initials: string;
  avatar_color: string;
  logo_url?: string;
  storefront_image_url?: string;
  description?: string;
  website_url: string;
  myshopify_domain?: string;
  instagram_url?: string;
  facebook_url?: string;
  tiktok_url?: string;
  youtube_url?: string;
  meta_page_id?: string;
  meta_ad_library_url?: string;
  category: string;
  sub_categories?: string[];
  market: MarketCode;
  language?: string;
  is_shopify: boolean;
  shopify_theme?: string;
  founded_date?: string;
  origin_country?: string;
  country_code?: string;
  currency?: string;
  products_count?: number;
  top_products?: ProductPreview[];
  latest_products?: ProductPreview[];
  is_tracked: boolean;
  folder_ids?: string[];
  active_ads_count?: number;
  estimated_monthly_reach?: number;
  estimated_aov?: number;
  estimated_aov_currency?: string;
  aov_source?: "firecrawl" | "estimated";
  aov_has_bundles?: boolean;
  aov_note?: string;
  monthly_visits?: number;
  traffic_source?: "similarweb" | "tranco_estimate";
  tranco_rank?: number;
  traffic_growth_pct?: number;
  traffic_history?: TrafficPoint[];
  ads_timeline?: AdsTimelinePoint[];
  ads_history?: number[];
  visitor_countries?: CountryShare[];
  targeted_countries?: CountryShare[];
  trustpilot_score?: number;
  trustpilot_reviews?: number;
  ig_followers?: number;
  fb_likes?: number;
  pixels?: string[];
  shopify_apps?: string[];
  discovered_landing_pages?: DiscoveredLandingPage[];
  last_synced_at: string;
}

export interface Board {
  id: string;
  name: string;
  description: string;
  accent_color: string;
  parent_id?: string | null;
  created_at: string;
}

export interface Ad {
  id: string;
  brand_id: string;
  brand_name: string;
  brand_handle: string;
  brand_avatar_initials: string;
  brand_avatar_color: string;
  brand_logo_url?: string;
  brand_live_ads?: number;
  market: MarketCode;
  source_type: SourceType;
  source_url: string;
  external_ad_id?: string;
  media_type: MediaType;
  display_format?: DisplayFormat;
  media_url: string;
  original_mp4_url?: string;
  audio_url?: string;
  thumbnail_url: string;
  fallback_image_url?: string;
  carousel_cards?: CarouselCard[];
  ad_versions?: AdVersion[];
  ad_versions_checked?: boolean;
  aspect_ratio: "3:4" | "1:1" | "9:16";
  duration_seconds?: number;
  primary_text: string;
  extracted_hook?: string;
  hook_category?: string;
  headline: string;
  link_description?: string;
  cta_text: string;
  landing_page_url: string;
  landing_page_path?: string;
  is_active: boolean;
  started_running_at: string;
  eu_reach?: number;
  gender_audience?: string;
  age_min?: number;
  age_max?: number;
  targeted_countries?: string[];
  audience_breakdown?: CountryReachBreakdown[];
  payer_name?: string;
  estimated_spend?: number;
  daily_spend?: number;
  duplicated_count?: number;
  platforms: string[];
  status: AdStatus;
  ai_hook_verbal?: string;
  ai_hook_visual?: string;
  ai_angle?: string;
  ai_format?: string;
  ai_transcript?: string;
  ai_script_breakdown?: ScriptBreakdown;
  ai_why_it_works?: string[];
  ai_provider?: string;
  ai_analyzed_at?: string;
  ai_analysis?: AdAiAnalysis;
  tags: string[];
  board_ids: string[];
  user_notes: string;
  is_favorite: boolean;
  created_at: string;
}

export interface ConnectorStatus {
  supabase: boolean;
  scrapeCreators: boolean;
  apify: boolean;
  similarweb: boolean;
  firecrawl: boolean;
  transcription: boolean;
  passcodeLock: boolean;
  mcp: boolean;
  geminiAi?: boolean;
  mode: "live" | "demo";
}

export interface DmColleague {
  id: string;
  email: string;
  full_name: string;
  avatar_url: string | null;
  is_self?: boolean;
}

export interface DmSharedSnapshot {
  type: "ad" | "brand";
  id: string;
  title: string;
  subtitle?: string;
  brand_id?: string;
  brand_name?: string;
  thumbnail_url?: string | null;
  logo_url?: string | null;
  media_type?: MediaType;
  category?: string;
  market?: MarketCode;
  active_ads_count?: number;
}

export interface DmMessage {
  id: string;
  sender_id: string;
  recipient_id: string;
  body: string;
  shared_ad_id: string | null;
  shared_brand_id: string | null;
  shared_snapshot: DmSharedSnapshot | null;
  read_at: string | null;
  created_at: string;
}

export interface DmConversationSummary {
  colleague: DmColleague;
  last_message: DmMessage | null;
  unread_count: number;
}

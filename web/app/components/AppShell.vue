<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue'
import { useRoute } from '#imports'
import {
  Search,
  BarChart3,
  ShieldCheck,
  Info,
  Database,
  Code2,
  KeyRound,
  Github,
  ExternalLink,
  Menu,
  X,
  Truck,
  PanelLeftClose,
  PanelLeftOpen
} from 'lucide-vue-next'

const route = useRoute()
const mobileOpen = ref(false)
const isCollapsed = ref(false)
const drawerRef = ref<HTMLElement | null>(null)
const toggleButtonRef = ref<HTMLButtonElement | null>(null)
let previousActiveElement: HTMLElement | null = null
let mediaQueryList: MediaQueryList | null = null

function toggleSidebarCollapse() {
  isCollapsed.value = !isCollapsed.value
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem('omc_sidebar_collapsed', String(isCollapsed.value))
    } catch {}
  }
}

function openMobile() {
  if (mobileOpen.value) return
  previousActiveElement = document.activeElement as HTMLElement | null
  mobileOpen.value = true
  if (typeof document !== 'undefined') {
    document.body.style.overflow = 'hidden'
  }
  nextTick(() => {
    // Focus close button or first focusable element inside drawer
    const focusable = drawerRef.value?.querySelectorAll<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
    )
    if (focusable && focusable.length > 0) {
      focusable[0].focus()
    }
  })
}

function closeMobile(restoreFocus = true) {
  if (!mobileOpen.value) return
  mobileOpen.value = false
  if (typeof document !== 'undefined') {
    document.body.style.overflow = ''
  }
  if (restoreFocus && previousActiveElement) {
    nextTick(() => {
      previousActiveElement?.focus()
      previousActiveElement = null
    })
  }
}

function toggleMobile() {
  if (mobileOpen.value) {
    closeMobile(true)
  } else {
    openMobile()
  }
}

// Close drawer on route change
watch(() => route.path, () => {
  if (mobileOpen.value) {
    closeMobile(false)
  }
})

// Handle escape key, drawer focus trap, and keyboard shortcuts
function onKeyDown(e: KeyboardEvent) {
  // Global toggle shortcut: Cmd+B or Ctrl+B to collapse/expand sidebar
  if ((e.metaKey || e.ctrlKey) && (e.key === 'b' || e.key === 'B')) {
    const target = e.target as HTMLElement | null
    if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) {
      return
    }
    e.preventDefault()
    toggleSidebarCollapse()
    return
  }

  if (!mobileOpen.value) return

  if (e.key === 'Escape') {
    e.preventDefault()
    closeMobile(true)
    return
  }

  if (e.key === 'Tab' && drawerRef.value) {
    const focusables = Array.from(
      drawerRef.value.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    ).filter(el => el.offsetParent !== null)

    if (focusables.length === 0) return

    const first = focusables[0]
    const last = focusables[focusables.length - 1]

    if (e.shiftKey) {
      if (document.activeElement === first) {
        e.preventDefault()
        last.focus()
      }
    } else {
      if (document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
  }
}

function onMediaChange(e: MediaQueryListEvent) {
  if (e.matches && mobileOpen.value) {
    closeMobile(false)
  }
}

onMounted(() => {
  try {
    const saved = localStorage.getItem('omc_sidebar_collapsed')
    if (saved === 'true') {
      isCollapsed.value = true
    }
  } catch {}
  window.addEventListener('keydown', onKeyDown)
  if (typeof window.matchMedia === 'function') {
    mediaQueryList = window.matchMedia('(min-width: 960px)')
    mediaQueryList.addEventListener('change', onMediaChange)
  }
})

onUnmounted(() => {
  window.removeEventListener('keydown', onKeyDown)
  if (mediaQueryList) {
    mediaQueryList.removeEventListener('change', onMediaChange)
  }
  if (typeof document !== 'undefined') {
    document.body.style.overflow = ''
  }
})

interface NavItem {
  label: string
  to?: string
  href?: string
  icon: any
  badge?: string
  exact?: boolean
  external?: boolean
  description: string
}

interface NavSection {
  title: string
  items: NavItem[]
}

const navSections = computed<NavSection[]>(() => [
  {
    title: 'Intelligence',
    items: [
      {
        label: 'Search',
        to: '/',
        exact: true,
        icon: Search,
        badge: '2.25M',
        description: 'FMCSA carrier records, authority, fleet and safety, queried in the browser'
      },
      {
        label: 'Analytics & Stats',
        to: '/stats',
        icon: BarChart3,
        description: 'National & state leaderboards, inspection trends, violations'
      },
      {
        label: 'Dataset Status',
        to: '/status',
        icon: ShieldCheck,
        description: 'Snapshot checksums, pipeline integrity & row counts'
      },
      {
        label: 'Verify a Carrier',
        to: '/verify',
        icon: KeyRound,
        description: 'FMCSA operating authority key & RFC 6376 WebCrypto .eml docket verifier'
      }
    ]
  },
  {
    title: 'Documentation',
    items: [
      {
        label: 'About',
        to: '/about',
        icon: Info,
        description: 'What this lookup does and what a row does not prove'
      },
      {
        label: 'Sources & Method',
        to: '/sources',
        icon: Database,
        description: 'Public USDOT / FMCSA datasets & refresh pipelines'
      },
      {
        label: 'API Reference',
        to: '/api-docs',
        icon: Code2,
        description: 'OpenAPI specification, Parquet partitions & HTTP range'
      },
      {
        label: 'GitHub Repository',
        href: 'https://github.com/AndrianBalanescu/fmcsa-census',
        icon: Github,
        external: true,
        description: 'Open-source AGPL-3.0 codebase & issue tracker'
      }
    ]
  }
])

function isActive(item: NavItem): boolean {
  if (!item.to) return false
  if (item.exact || item.to === '/') {
    return route.path === '/'
  }
  return route.path === item.to || route.path.startsWith(item.to + '/')
}

const activeSectionTitle = computed(() => {
  if (route.path === '/') return 'Search'
  if (route.path.startsWith('/stats')) return 'Stats'
  if (route.path.startsWith('/status')) return 'Status'
  if (route.path.startsWith('/verify')) return 'Verify'
  if (route.path.startsWith('/about')) return 'About'
  if (route.path.startsWith('/sources')) return 'Sources'
  if (route.path.startsWith('/api-docs')) return 'API'
  return 'Carrier Intel'
})
</script>

<template>
  <div class="tdot-shell">
    <!-- Accessible Skip Link -->
    <a href="#main-content" class="tdot-skip-link">
      Skip to main content
    </a>

    <!-- Mobile Top Navigation Bar (< 960px) -->
    <header class="tdot-mobile-bar" aria-label="Mobile Header" :inert="mobileOpen ? '' : undefined">
      <NuxtLink to="/" class="tdot-mobile-brand" aria-label="OhMyCarrier Home">
        <Truck class="tdot-brand-icon" aria-hidden="true" />
        <span class="tdot-brand-name">OhMy<strong>Carrier</strong></span>
      </NuxtLink>

      <div class="tdot-mobile-actions">
        <span class="tdot-mobile-route-tag">{{ activeSectionTitle }}</span>
        <button
          ref="toggleButtonRef"
          type="button"
          class="tdot-mobile-toggle"
          :aria-expanded="mobileOpen ? 'true' : 'false'"
          aria-controls="tdot-mobile-drawer"
          :aria-label="mobileOpen ? 'Close navigation menu' : 'Open navigation menu'"
          @click="toggleMobile"
        >
          <X v-if="mobileOpen" class="w-5 h-5" aria-hidden="true" />
          <Menu v-else class="w-5 h-5" aria-hidden="true" />
        </button>
      </div>
    </header>

    <!-- Mobile Drawer Backdrop -->
    <div
      v-if="mobileOpen"
      class="tdot-mobile-backdrop"
      @click="closeMobile(true)"
      aria-hidden="true"
    />

    <!-- Mobile Drawer Overlay -->
    <div
      id="tdot-mobile-drawer"
      ref="drawerRef"
      class="tdot-mobile-drawer"
      :class="{ 'is-open': mobileOpen }"
      :inert="!mobileOpen ? '' : undefined"
      :aria-hidden="!mobileOpen ? 'true' : undefined"
      role="dialog"
      aria-modal="true"
      aria-label="Mobile Navigation Menu"
    >
      <div class="tdot-drawer-head">
        <NuxtLink to="/" class="tdot-brand" @click="closeMobile(false)">
          <Truck class="tdot-brand-icon" aria-hidden="true" />
          <div class="tdot-brand-meta">
            <span class="tdot-brand-name">OhMy<strong>Carrier</strong></span>
            <span class="tdot-brand-badge">FMCSA Public Record</span>
          </div>
        </NuxtLink>
        <button
          type="button"
          class="tdot-drawer-close"
          aria-label="Close navigation"
          @click="closeMobile(true)"
        >
          <X class="w-5 h-5" aria-hidden="true" />
        </button>
      </div>

      <div class="tdot-drawer-body">
        <nav class="tdot-nav-sections" aria-label="Drawer Navigation">
          <div
            v-for="section in navSections"
            :key="section.title"
            class="tdot-nav-group"
          >
            <div class="tdot-group-title">{{ section.title }}</div>
            <ul class="tdot-nav-list">
              <li
                v-for="item in section.items"
                :key="item.label"
                class="tdot-nav-item"
              >
                <!-- Nuxt Link for internal routes -->
                <NuxtLink
                  v-if="item.to"
                  :to="item.to"
                  class="tdot-nav-link"
                  :class="{ 'is-active': isActive(item) }"
                  :aria-current="isActive(item) ? 'page' : undefined"
                  :title="item.description"
                  @click="closeMobile(false)"
                >
                  <component :is="item.icon" class="tdot-nav-icon" aria-hidden="true" />
                  <span class="tdot-nav-label">{{ item.label }}</span>
                  <span v-if="item.badge" class="tdot-nav-pill">{{ item.badge }}</span>
                </NuxtLink>

                <!-- Static anchor for public HTML docs / GitHub -->
                <a
                  v-else-if="item.href"
                  :href="item.href"
                  class="tdot-nav-link"
                  :target="item.external ? '_blank' : undefined"
                  :rel="item.external ? 'noopener noreferrer' : undefined"
                  :title="item.description"
                  @click="closeMobile(false)"
                >
                  <component :is="item.icon" class="tdot-nav-icon" aria-hidden="true" />
                  <span class="tdot-nav-label">{{ item.label }}</span>
                  <ExternalLink v-if="item.external" class="tdot-external-icon" aria-hidden="true" />
                </a>
              </li>
            </ul>
          </div>
        </nav>
      </div>
    </div>

    <!-- Desktop Sidebar (>= 960px) -->
    <aside
      class="tdot-sidebar"
      :class="{ 'is-collapsed': isCollapsed }"
      aria-label="Sidebar Navigation"
      :inert="mobileOpen ? '' : undefined"
    >
      <div class="tdot-sidebar-inner">
        <!-- Brand & Toggle Header -->
        <div class="tdot-sidebar-header">
          <NuxtLink
            to="/"
            class="tdot-brand"
            :title="isCollapsed ? 'OhMyCarrier — Home Search' : 'OhMyCarrier — Return to home search'"
          >
            <Truck class="tdot-brand-icon" aria-hidden="true" />
            <div v-show="!isCollapsed" class="tdot-brand-meta">
              <span class="tdot-brand-name">OhMy<strong>Carrier</strong></span>
              <span class="tdot-brand-badge">FMCSA Intelligence</span>
            </div>
          </NuxtLink>
          <button
            type="button"
            class="tdot-sidebar-collapse-btn"
            :aria-label="isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'"
            :title="isCollapsed ? 'Expand sidebar (⌘B)' : 'Collapse sidebar (⌘B)'"
            @click="toggleSidebarCollapse"
          >
            <PanelLeftOpen v-if="isCollapsed" class="w-4 h-4" aria-hidden="true" />
            <PanelLeftClose v-else class="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <!-- Navigation Groups -->
        <nav class="tdot-nav-sections" aria-label="Main Navigation">
          <div
            v-for="section in navSections"
            :key="section.title"
            class="tdot-nav-group"
          >
            <div class="tdot-group-title">{{ section.title }}</div>
            <ul class="tdot-nav-list">
              <li
                v-for="item in section.items"
                :key="item.label"
                class="tdot-nav-item"
              >
                <!-- Nuxt Link for internal app pages -->
                <NuxtLink
                  v-if="item.to"
                  :to="item.to"
                  class="tdot-nav-link"
                  :class="{ 'is-active': isActive(item) }"
                  :aria-current="isActive(item) ? 'page' : undefined"
                  :title="isCollapsed ? `${item.label} — ${item.description}` : item.description"
                >
                  <component :is="item.icon" class="tdot-nav-icon" aria-hidden="true" />
                  <span class="tdot-nav-label">{{ item.label }}</span>
                  <span v-if="item.badge" class="tdot-nav-pill">{{ item.badge }}</span>
                </NuxtLink>

                <!-- Static Anchor for external links (e.g. GitHub) -->
                <a
                  v-else-if="item.href"
                  :href="item.href"
                  class="tdot-nav-link"
                  :target="item.external ? '_blank' : undefined"
                  :rel="item.external ? 'noopener noreferrer' : undefined"
                  :title="isCollapsed ? `${item.label} — ${item.description}` : item.description"
                >
                  <component :is="item.icon" class="tdot-nav-icon" aria-hidden="true" />
                  <span class="tdot-nav-label">{{ item.label }}</span>
                  <ExternalLink v-if="item.external" class="tdot-external-icon" aria-hidden="true" />
                </a>
              </li>
            </ul>
          </div>
        </nav>

        <!-- Sidebar Footer Status -->
        <div class="tdot-sidebar-footer">
          <div
            class="tdot-sidebar-status"
            :title="isCollapsed ? '2.25M records active' : undefined"
          >
            <span class="tdot-status-pulse" aria-hidden="true" />
            <span class="tdot-status-label">2.25M Carrier Records</span>
          </div>
          <div class="tdot-sidebar-legal">
            AGPL-3.0 · DuckDB-Wasm<br />
            Public FMCSA datasets
          </div>
        </div>
      </div>
    </aside>

    <!-- Main Workspace Area -->
    <div class="tdot-main-wrap" :inert="mobileOpen ? '' : undefined">
      <div id="main-content" class="tdot-main-content" tabindex="-1">
        <slot />
      </div>

      <!-- Unified Consistent Footer -->
      <footer class="tdot-footer" role="contentinfo">
        <div class="tdot-footer-inner">
          <div class="tdot-footer-grid">
            <div class="tdot-footer-brand">
              <div class="tdot-footer-title">
                <Truck class="tdot-brand-icon" aria-hidden="true" />
                <span>OhMy<strong>Carrier</strong></span>
              </div>
              <p class="tdot-footer-desc">
                Queries run in your browser. Independent research tool; verify critical decisions with official records.
              </p>
              <div class="tdot-footer-badge flex flex-wrap items-center gap-2">
                <span>AGPL-3.0 License · Open Data</span>
              </div>
              <div class="pt-2">
                <SystemStatusWidget />
              </div>
            </div>

            <div class="tdot-footer-col">
              <div class="tdot-footer-col-title">Intelligence</div>
              <ul class="tdot-footer-links">
                <li><NuxtLink to="/" class="tdot-footer-link">Search</NuxtLink></li>
                <li><NuxtLink to="/stats" class="tdot-footer-link">Analytics &amp; Stats</NuxtLink></li>
                <li><NuxtLink to="/status" class="tdot-footer-link">Dataset Integrity</NuxtLink></li>
                <li><NuxtLink to="/verify" class="tdot-footer-link">Verify a Carrier</NuxtLink></li>
              </ul>
            </div>

            <div class="tdot-footer-col">
              <div class="tdot-footer-col-title">Documentation</div>
              <ul class="tdot-footer-links">
                <li><NuxtLink to="/about" class="tdot-footer-link">About Project</NuxtLink></li>
                <li><NuxtLink to="/sources" class="tdot-footer-link">Sources &amp; Pipeline</NuxtLink></li>
                <li><NuxtLink to="/api-docs" class="tdot-footer-link">API &amp; Parquet Specs</NuxtLink></li>
                <li>
                  <a
                    href="https://github.com/AndrianBalanescu/fmcsa-census"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="tdot-footer-link"
                  >
                    GitHub Repository ↗
                  </a>
                </li>
              </ul>
            </div>
          </div>

          <!-- Live stats strip (fuel, inspections, changes pills) -->
          <FooterStatsStrip />

          <div class="tdot-footer-bottom">
            <div>
              A dated public FMCSA snapshot, queried in your browser. A row is not a clearance.
            </div>
          </div>
        </div>
      </footer>
    </div>

  </div>
</template>

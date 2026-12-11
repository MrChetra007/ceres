import { createRouter, createWebHistory } from 'vue-router'
import { state, loadSubscription } from '../store'
import LandingPage from '../views/LandingPage.vue'

const routes = [
  { path: '/', name: 'landing', component: LandingPage },
  { path: '/map', name: 'map', component: () => import('../views/MapView.vue') },
  {
    path: '/government',
    name: 'government',
    component: () => import('../views/GovernmentDashboard.vue'),
  },
  {
    path: '/admin',
    name: 'admin',
    component: () => import('../views/AdminDashboard.vue'),
  },
  { path: '/pricing', name: 'pricing', component: () => import('../views/PricingPage.vue') },
  { path: '/billing', name: 'billing', component: () => import('../views/BillingRedirect.vue') },
]

const router = createRouter({
  history: createWebHistory(),
  routes,
})

router.beforeEach(async (to) => {
  // /government is an extension-viewer surface (super_admin may also view it).
  // The database function is the real security boundary; this guard is UX only.
  if (to.name === 'government') {
    if (!state.supabaseUser) return { name: 'map' }
    if (!state.roleLoaded) {
      try {
        await loadSubscription()
      } catch (e) {}
    }
    if (state.role !== 'extension_viewer' && state.role !== 'super_admin') {
      return { name: 'map' }
    }
  }

  // /admin is the super_admin surface. The admin RPCs are the real boundary;
  // this guard is UX only.
  if (to.name === 'admin') {
    if (!state.supabaseUser) return { name: 'map' }
    if (!state.roleLoaded) {
      try {
        await loadSubscription()
      } catch (e) {}
    }
    if (state.role !== 'super_admin') return { name: 'map' }
  }

  if (to.name === 'landing' && state.supabaseUser) {
    return { name: 'map' }
  }
  // unauthenticated visitor on the public landing must always see the
  // landing page, even if a past onboarding run persisted `ndvi_landing_done`
  // (which would otherwise leave `landingVisible === false` -> blank page)
  if (to.name === 'landing' && !state.supabaseUser) {
    state.landingVisible = true
  }
  // unauthenticated visitor landing on the map must get the sign-in popup
  if (to.name === 'map' && !state.supabaseUser) {
    state.authOverlayVisible = true
  }
})

export default router

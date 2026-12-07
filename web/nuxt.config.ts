import { defineNuxtConfig } from 'nuxt/config'

// GitHub Pages serves this repo as a project site. The deploy workflow passes
// NUXT_APP_BASE_URL so assets, router and links resolve under the subpath;
// local dev keeps the root base.
const baseURL = process.env.NUXT_APP_BASE_URL || '/'

export default defineNuxtConfig({
  compatibilityDate: '2026-10-22',
  runtimeConfig: {
    public: {
      dataBaseUrl: process.env.NUXT_PUBLIC_DATA_BASE_URL || ''
    }
  },
  ssr: true,
  css: [
    '~/assets/css/system.css',
    '~/assets/css/dashboard.css'
  ],
  app: {
    baseURL,
    head: {
      htmlAttrs: { lang: 'en' },
      title: 'OhMyCarrier',
      meta: [
        { charset: 'utf-8' },
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'description', content: 'Look up a carrier by DOT, MC, name, phone, email, VIN, or plate. Authority, insurance, inspections, and the snapshot date. In your browser.' },
        { name: 'theme-color', content: '#102c36' },
        { name: 'robots', content: 'index, follow' },
        { property: 'og:type', content: 'website' },
        { property: 'og:site_name', content: 'OhMyCarrier' },
        { property: 'og:title', content: 'OhMyCarrier' },
        { property: 'og:description', content: 'DOT, MC, name, phone, email, VIN, or plate. Authority, insurance, inspections, and the snapshot date.' },
        { name: 'twitter:card', content: 'summary' },
        { name: 'twitter:title', content: 'OhMyCarrier' },
        { name: 'twitter:description', content: 'DOT, MC, name, phone, email, VIN, or plate. Authority, insurance, inspections, and the snapshot date.' }
      ],
      link: [
        { rel: 'manifest', href: `${baseURL}manifest.webmanifest` },
        { rel: 'icon', type: 'image/svg+xml', href: `${baseURL}fish.svg` },
        { rel: 'icon', href: `${baseURL}favicon.ico` },
        { rel: 'apple-touch-icon', href: `${baseURL}icons/icon-192.png` }
      ]
    }
  },
  modules: [
    '@unocss/nuxt'
  ],
  nitro: {
    preset: 'static',
    routeRules: {
      '/': { ssr: true },
      '/**': { ssr: false },
      '/about': { ssr: true },
      '/sources': { ssr: true },
      '/verify': { ssr: true },
      '/license': { ssr: true },
      '/status': { ssr: false },
      '/stats': { ssr: false },
      '/teststats': { ssr: false }
    },
    prerender: {
      routes: [
        '/',
        '/status',
        '/stats',
        '/teststats',
        '/about',
        '/sources',
        '/license',
        '/verify'
      ]
    }
  }
})

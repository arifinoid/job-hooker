import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter } from 'react-router-dom'
import React from 'react'
import ReactDOM from 'react-dom/client'
import { App } from './App'
import { Toaster } from '@/components/ui/toaster'
import { ThemeProvider } from '@/hooks/use-theme'
import { LocaleProvider } from '@/i18n/provider'
import { TourProvider } from '@/components/tour/tour-provider'
import './index.css'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5,
      retry: 1,
    },
  },
})

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        {/* The locale sits above the router: the navigation, the tour overlay,
            and every page show translated text. */}
        <LocaleProvider>
          <BrowserRouter>
            {/* The tour needs the router (it walks between pages) and it has to
                sit above the pages, so it is mounted here. */}
            <TourProvider>
              <App />
            </TourProvider>
            <Toaster />
          </BrowserRouter>
        </LocaleProvider>
      </ThemeProvider>
    </QueryClientProvider>
  </React.StrictMode>
)

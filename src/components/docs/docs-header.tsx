'use client';
import { createContext, use, type ReactNode } from 'react';
import { Menu } from 'lucide-react';
import { useSearchContext } from 'fumadocs-ui/contexts/search';
import { SidebarTrigger } from 'fumadocs-ui/layouts/notebook/slots/sidebar';
import { SiteHeader } from '@/components/site-header';

interface DocsHeaderProps {
  appName: string;
  githubUrl: string;
  hasPackages: boolean;
  hasProjects: boolean;
}

const HeaderProps = createContext<DocsHeaderProps | null>(null);

// Fumadocs renders its header slot without props, so the layout hands them over here.
export function DocsHeaderProvider({ children, ...props }: DocsHeaderProps & { children: ReactNode }) {
  return <HeaderProps value={props}>{children}</HeaderProps>;
}

export function DocsHeader() {
  const props = use(HeaderProps);
  const { setOpenSearch } = useSearchContext();
  if (!props) {
    throw new Error('DocsHeader needs a DocsHeaderProvider above it');
  }
  const { appName, githubUrl, hasPackages, hasProjects } = props;

  return (
    <SiteHeader
      docs
      appName={appName}
      githubUrl={githubUrl}
      links={[
        ...(hasPackages ? [{ label: 'Packages', href: '/#packages' }] : []),
        ...(hasProjects ? [{ label: 'Projects', href: '/#projects' }] : []),
        { label: 'llms.txt', href: '/llms.txt' },
      ]}
      onSearch={() => setOpenSearch(true)}
      menu={
        <SidebarTrigger className="site-menu" aria-label="Open the sidebar">
          <Menu aria-hidden />
        </SidebarTrigger>
      }
    />
  );
}

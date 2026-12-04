import { PilotBar } from '@/components/PilotBar';
import { PublicHeader } from '@/components/PublicHeader';
import { SiteFooter } from '@/components/SiteFooter';
import { MotionObserver } from '@/components/motion/MotionObserver';

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <PilotBar />
      <PublicHeader />
      {children}
      <SiteFooter />
      <MotionObserver />
    </>
  );
}

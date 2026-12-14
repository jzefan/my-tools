import { CompressView } from '../../components/CompressView';
import { ConvertView } from '../../components/ConvertView';
import { ImageCompressView } from '../../components/ImageCompressView';
import { MergeView } from '../../components/MergeView';
import { SealView } from '../../components/SealView';
import { SystemView } from '../../components/SystemView';
import { WatermarkView } from '../../components/WatermarkView';
import { TabErrorBoundary } from '../../components/common/TabErrorBoundary';
import type { PluginViewProps } from '../types';

export default function DocsHost({ tab, launch, active, integrationStatus, refreshIntegrationStatus }: PluginViewProps) {
  const directory = launch?.initial_directory || '';
  const files = launch?.initial_paths || [];
  const firstFile = files[0];
  return (
    <>
      <div className={`h-full flex flex-col flex-1 ${active && tab === 'merge' ? '' : 'hidden'}`}>
        <TabErrorBoundary tabName="合并文件">
          <MergeView key={directory || 'default_merge'} initialDirectory={directory} initialFiles={files} />
        </TabErrorBoundary>
      </div>
      <div className={`h-full flex flex-col flex-1 ${active && tab === 'convert' ? '' : 'hidden'}`}>
        <TabErrorBoundary tabName="格式转换">
          <ConvertView key={firstFile || 'default_convert'} initialFile={firstFile} />
        </TabErrorBoundary>
      </div>
      <div className={`h-full flex flex-col flex-1 ${active && tab === 'compress' ? '' : 'hidden'}`}>
        <TabErrorBoundary tabName="压缩文档">
          <CompressView
            key={firstFile || 'default_compress'}
            initialFile={firstFile}
            integrationStatus={integrationStatus}
          />
        </TabErrorBoundary>
      </div>
      <div className={`h-full min-h-0 flex flex-col flex-1 ${active && tab === 'image-compress' ? '' : 'hidden'}`}>
        <TabErrorBoundary tabName="图片压缩">
          <ImageCompressView />
        </TabErrorBoundary>
      </div>
      <div className={`h-full flex flex-col flex-1 ${active && tab === 'watermark' ? '' : 'hidden'}`}>
        <TabErrorBoundary tabName="文档水印">
          <WatermarkView
            key={firstFile || 'default_watermark'}
            initialFile={firstFile}
            isActive={active && tab === 'watermark'}
          />
        </TabErrorBoundary>
      </div>
      <div className={`h-full flex flex-col flex-1 ${active && tab === 'seal' ? '' : 'hidden'}`}>
        <TabErrorBoundary tabName="电子章">
          <SealView key={firstFile || 'default_seal'} initialFile={firstFile} isActive={active && tab === 'seal'} />
        </TabErrorBoundary>
      </div>
      <div className={`h-full flex flex-col flex-1 ${active && tab === 'system' ? '' : 'hidden'}`}>
        <TabErrorBoundary tabName="系统设置">
          <SystemView status={integrationStatus} refreshStatus={refreshIntegrationStatus} />
        </TabErrorBoundary>
      </div>
    </>
  );
}

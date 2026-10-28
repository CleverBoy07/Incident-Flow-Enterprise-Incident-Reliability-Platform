import Topbar from '../../components/layout/Topbar';
import AttachmentsPanel from '../../components/files/AttachmentsPanel';

export default function FilesPage() {
  return (
    <>
      <Topbar title="Files & knowledge" subtitle="Organization documents. Index runbooks and postmortems so AI investigations can cite them." />
      <div className="page">
        <AttachmentsPanel title="Recent organization files" />
      </div>
    </>
  );
}

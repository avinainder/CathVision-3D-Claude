// Load a CT volume from a set of files: one .nrrd, one .nii/.nii.gz, or a DICOM series.
import { readNRRD } from './nrrd.js';
import { readNIfTI } from './nifti.js';
import { readDICOMSeries } from './dicom.js';

export { readNRRD, writeNRRD } from './nrrd.js';
export { readNIfTI } from './nifti.js';
export { readDICOMSeries, parseDICOM, writeDICOMSlice } from './dicom.js';

/** @param files Array of { name, arrayBuffer(): Promise<ArrayBuffer> } (e.g. File objects) */
export async function loadVolumeFromFiles(files) {
  files = [...files];
  const nrrd = files.find((f) => /\.nrrd$/i.test(f.name));
  if (nrrd) return readNRRD(await nrrd.arrayBuffer());
  const nii = files.find((f) => /\.nii(\.gz)?$/i.test(f.name));
  if (nii) return readNIfTI(await nii.arrayBuffer());
  const dcm = files.filter((f) => !/\.(txt|json|xml|jpg|png|DS_Store)$/i.test(f.name) && f.name !== 'DICOMDIR');
  return readDICOMSeries(await Promise.all(dcm.map((f) => f.arrayBuffer())));
}

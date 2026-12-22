import * as crypto from 'node:crypto';
import {
  computeCloudinarySignature,
  extractCloudinaryPublicIdFromUrl,
} from './cloudinary.service';

describe('CloudinaryService helpers', () => {
  it('menghitung tanda tangan SHA-1 Cloudinary secara deterministik sesuai urutan alfabetis', () => {
    const sig = computeCloudinarySignature(
      {
        timestamp: 1700000000,
        folder: 'smart-sedekah/campaigns',
        public_id: 'camp1_v1_cover',
        overwrite: 'true',
      },
      'my_secret_key',
    );
    const expected = crypto
      .createHash('sha1')
      .update(
        'folder=smart-sedekah/campaigns&overwrite=true&public_id=camp1_v1_cover&timestamp=1700000000my_secret_key',
      )
      .digest('hex');

    expect(sig).toBe(expected);
  });

  it('mengekstrak public_id dari URL secure_url Cloudinary dan menolak domain lain', () => {
    expect(
      extractCloudinaryPublicIdFromUrl(
        'https://res.cloudinary.com/demo-cloud/image/upload/v1734912000/smart-sedekah/campaigns/6b2a_cover.jpg',
        'demo-cloud',
      ),
    ).toBe('smart-sedekah/campaigns/6b2a_cover');

    expect(
      extractCloudinaryPublicIdFromUrl(
        'https://res.cloudinary.com/other-cloud/image/upload/v1734912000/smart-sedekah/campaigns/6b2a_cover.jpg',
        'demo-cloud',
      ),
    ).toBeNull();

    expect(
      extractCloudinaryPublicIdFromUrl(
        'https://example.com/demo-cloud/image/upload/v1/abc.jpg',
      ),
    ).toBeNull();
  });
});

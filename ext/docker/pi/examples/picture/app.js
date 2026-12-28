const picture = document.querySelector('img');
const status = document.querySelector('output');
const surface = window.SurestInfoAppSurface;
const source = Object.values(window.__SURESTINFO_APP_FILES__).find(value=>value.startsWith('data:image/jpeg;base64,'));
picture.src = source;
document.querySelector('#copy').onclick = async ()=>{
    try {
        await picture.decode();
        const canvas = document.createElement('canvas');
        canvas.width = picture.naturalWidth;
        canvas.height = picture.naturalHeight;
        canvas.getContext('2d').drawImage(picture,0,0);
        const png = await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
        await surface.copy(png);
        status.textContent = 'Copied';
    } catch { status.textContent = 'Copy blocked. Try Download.'; }
};
document.querySelector('#download').onclick = async ()=>{
    try {
        const bytes = Uint8Array.from(atob(source.split(',')[1]),c=>c.charCodeAt(0));
        await surface.download(new Blob([bytes],{type:'image/jpeg'}),'picture.jpg');
        status.textContent = 'Download requested';
    } catch { status.textContent = 'Download blocked. Use Project Files.'; }
};

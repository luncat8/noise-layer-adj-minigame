// owns: Canvas2D glyph rasterization for hidden-word masks
// edit for: word layout, font fitting, mask threshold
function wordMask(size, word) {
	const c = document.createElement('canvas');
	c.width = c.height = size;
	const cx = c.getContext('2d');
	const margin = size * 0.12;
	cx.fillStyle = '#fff';
	cx.textAlign = 'center';
	cx.textBaseline = 'middle';
	cx.letterSpacing = '0.1em';
	let font = Math.floor(size * 0.5);
	cx.font = 'bold ' + font + 'px Arial, Helvetica, sans-serif';
	const width = cx.measureText(word).width;
	if (width > size - 2 * margin) {
		font = Math.floor(font * (size - 2 * margin) / width);
		cx.font = 'bold ' + font + 'px Arial, Helvetica, sans-serif';
	}
	cx.fillText(word, size / 2, size / 2);
	const data = cx.getImageData(0, 0, size, size).data;
	const mask = new Uint8Array(size * size);
	for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + 3] > 128 ? 1 : 0;
	return mask;
}

if (typeof module !== 'undefined') module.exports = { wordMask };

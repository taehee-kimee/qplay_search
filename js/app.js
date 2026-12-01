// Feature Flags 및 Workers 통합
// 주의: 브라우저에서 직접 TypeScript 모듈을 로드할 수 없으므로
// JavaScript로 변환된 버전을 사용하거나 번들러가 필요합니다.
// 여기서는 간단한 Feature Flag만 구현합니다.

const params = new URLSearchParams(location.search);
const storage = typeof localStorage !== 'undefined' ? localStorage : null;

const FEATURES = {
    enableOcrPool: params.get('ocr_pool') === '1' || storage?.getItem('qplay:ocr_pool') === '1' || true,
    enableFastSearch: params.get('fast') === '1' || storage?.getItem('qplay:fastsearch') === '1' || false,
    enableShadowTest: params.get('shadow') === '1' || storage?.getItem('qplay:shadow_test') === '1' || false,
    enableTelemetry: params.get('telemetry') === '1' || storage?.getItem('qplay:telemetry') === '1' || false,
    maxConcurrentOcr: /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) ? 1 : 2
};

window.QPLAY_FEATURES = FEATURES;

// 디버그 모드 (URL 파라미터 ?debug=1 또는 localStorage에 qplay:debug=1 설정)
window.QPLAY_DEBUG = params.get('debug') === '1' || storage?.getItem('qplay:debug') === '1' || false;

if (window.QPLAY_DEBUG) {
    console.log('🔍 Qplay 디버그 모드 활성화');
    console.log('디버그 모드를 비활성화하려면: localStorage.removeItem("qplay:debug")');
}

// Workers 초기화 (기본적으로 비활성화, 필요시 활성화)
let ocrWorker = null;
let searchWorker = null;
let searchIndexBuilt = false;

async function initWorkers() {
    if (!FEATURES.enableOcrPool && !FEATURES.enableFastSearch) {
        return;
    }

    try {
        if (FEATURES.enableOcrPool && typeof Worker !== 'undefined') {
            ocrWorker = new Worker('workers/ocr.worker.ts');
            ocrWorker.postMessage({ type: 'get-flags', id: 'init' });
        }

        if (FEATURES.enableFastSearch && typeof Worker !== 'undefined') {
            searchWorker = new Worker('workers/search.worker.ts');
            searchWorker.postMessage({ type: 'get-flags', id: 'init' });
        }
    } catch (error) {
        console.warn('Workers 초기화 실패, 기존 방식 사용:', error);
    }
}

// 검색 인덱스 구축
async function buildSearchIndex() {
    if (!searchWorker || !FEATURES.enableFastSearch || searchIndexBuilt) {
        return;
    }

    try {
        const documents = (window.questionsData || []).map((item, index) => ({
            id: String(index),
            text: (item.question || '') + ' ' + (item.answer || ''),
            payload: item
        }));

        if (documents.length === 0) {
            return;
        }

        searchWorker.postMessage({
            type: 'build-index',
            id: 'build-' + Date.now(),
            documents,
            timeout: 10000
        });

        const handler = (event) => {
            if (event.data.type === 'index-ready') {
                searchIndexBuilt = true;
                console.log('검색 인덱스 구축 완료:', event.data.size);
                searchWorker.removeEventListener('message', handler);
            }
        };
        searchWorker.addEventListener('message', handler);
    } catch (error) {
        console.warn('검색 인덱스 구축 실패:', error);
    }
}

// Telemetry 로깅 (간단한 버전)
function logTelemetry(event) {
    if (!FEATURES.enableTelemetry) {
        return;
    }

    try {
        const eventData = {
            ...event,
            timestamp: Date.now(),
            userAgent: navigator.userAgent
        };

        // 로컬 스토리지에 버퍼링 (실제로는 서버로 전송)
        const buffer = JSON.parse(localStorage.getItem('qplay:telemetry_buffer') || '[]');
        buffer.push(eventData);
        if (buffer.length > 100) {
            buffer.shift();
        }
        localStorage.setItem('qplay:telemetry_buffer', JSON.stringify(buffer));
    } catch (error) {
        console.warn('Telemetry 로깅 실패:', error);
    }
}

window.initWorkers = initWorkers;
window.buildSearchIndex = buildSearchIndex;
window.logTelemetry = logTelemetry;
window.ocrWorker = ocrWorker;
window.searchWorker = searchWorker;

// 페이지 로드 시 Workers 초기화
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        initWorkers().then(() => {
            if (window.questionsData && window.questionsData.length > 0) {
                buildSearchIndex();
            }
        });
    });
} else {
    initWorkers().then(() => {
        if (window.questionsData && window.questionsData.length > 0) {
            buildSearchIndex();
        }
    });
}

// Toast 공지 팝업 기능
// 공지 내용의 해시값 계산 (간단한 해시 함수)
function calculateContentHash(content) {
    let hash = 0;
    if (!content) return '0';
    for (let i = 0; i < content.length; i++) {
        const char = content.charCodeAt(i);
        hash = ((hash << 5) - hash) + char;
        hash = hash & hash; // 32bit 정수로 변환
    }
    return Math.abs(hash).toString(36);
}

// 마크다운을 HTML로 변환 (필요시 사용)
function markdownToHtml(markdown) {
    let html = markdown;

    // 제목 변환
    html = html.replace(/^### (.*?)$/gm, '<strong style="font-size: 1.1em; color: #333;">$1</strong>');
    html = html.replace(/^## (.*?)$/gm, '<strong style="font-size: 1.2em; color: #333;">$1</strong>');
    html = html.replace(/^# (.*?)$/gm, '<strong style="font-size: 1.3em; color: #333;">$1</strong>');

    // 굵은 텍스트
    html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/__(.*?)__/g, '<strong>$1</strong>');

    // 기울임
    html = html.replace(/\*(.*?)\*/g, '<em>$1</em>');

    // 줄바꿈
    html = html.replace(/\n\n/g, '</p><p>');
    html = '<p>' + html + '</p>';

    // 리스트 변환
    html = html.replace(/<p>- (.*?)<\/p>/g, '<ul style="margin-left: 20px;"><li>$1</li></ul>');
    html = html.replace(/<p>\d+\. (.*?)<\/p>/g, '<ol style="margin-left: 20px;"><li>$1</li></ol>');

    // 구분선
    html = html.replace(/---/g, '<hr style="border: none; height: 1px; background: #e0e0e0; margin: 16px 0;">');

    return html;
}

// 공지 팝업 표시 (내용 해시 확인)
function showNoticeToast() {
    // DOM 요소들을 함수 내부에서 가져오기 (DOMContentLoaded 이후 실행되므로 안전)
    const noticeToastOverlay = document.getElementById('noticeToastOverlay');
    const noticeToast = document.getElementById('noticeToast');
    const noticeToastContent = document.getElementById('noticeToastContent');

    if (!noticeToast || !noticeToastOverlay || !noticeToastContent) return;

    // 공지 내용 가져오기
    const content = noticeToastContent.textContent || noticeToastContent.innerText || '';
    const contentHash = calculateContentHash(content);

    // 저장된 해시값과 비교
    const savedHash = localStorage.getItem('noticeToastContentHash');

    // 내용이 변경되었거나 처음 보는 경우 표시
    if (savedHash !== contentHash) {
        noticeToastOverlay.classList.add('show');
        noticeToast.classList.add('show');
    }
}

// 공지 팝업 닫기
function closeNoticeToast() {
    const noticeToast = document.getElementById('noticeToast');
    const noticeToastOverlay = document.getElementById('noticeToastOverlay');
    const noticeToastContent = document.getElementById('noticeToastContent');

    if (noticeToast && noticeToastOverlay && noticeToastContent) {
        noticeToast.classList.remove('show');
        noticeToastOverlay.classList.remove('show');

        // 현재 공지 내용의 해시값 저장
        const content = noticeToastContent.textContent || noticeToastContent.innerText || '';
        const contentHash = calculateContentHash(content);
        localStorage.setItem('noticeToastContentHash', contentHash);
    }
}

// 페이지 로드 시 이벤트 리스너 등록 및 공지 표시
window.addEventListener('DOMContentLoaded', function () {
    // 이벤트 리스너 등록
    const noticeToastClose = document.getElementById('noticeToastClose');
    const noticeToastOverlay = document.getElementById('noticeToastOverlay');

    if (noticeToastClose) {
        noticeToastClose.addEventListener('click', closeNoticeToast);
    }

    // 배경 클릭 시 닫기
    if (noticeToastOverlay) {
        noticeToastOverlay.addEventListener('click', closeNoticeToast);
    }

    // 공지 표시
    showNoticeToast();
});

let questionsData = [];
window.questionsData = questionsData; // Workers에서 접근 가능하도록
let currentSearchTerm = '';
let allSheetNames = [];
let selectedSheet = null; // 단일 선택으로 변경
let autoCopyEnabled = false;
let autoJokboEnabled = false;
let maxResults = 10; // 기본값 10개
let displayedCount = 0;
let allFilteredResults = [];
let debounceTimer = null;
let currentSearchRequestId = null;

// JSON 데이터 처리 함수
function processJsonData(jsonData) {
    try {
        questionsData = jsonData.data || [];
        window.questionsData = questionsData; // Workers에서 접근 가능하도록
        allSheetNames = jsonData.metadata?.sheets || [];

        // 시트 이름 추출 (데이터에서 고유한 시트 이름 찾기)
        if (allSheetNames.length === 0) {
            const uniqueSheets = new Set(jsonData.data.map(item => item.sheet));
            allSheetNames = Array.from(uniqueSheets);
        }

        // 초기화: 첫 번째 시트 선택
        selectedSheet = allSheetNames.length > 0 ? allSheetNames[0] : null;

        // 카테고리 선택 UI 생성
        createCategoryFilters();

        document.getElementById('searchInput').disabled = false;
        document.getElementById('cameraBtn').disabled = false;
        const totalCount = selectedSheet
            ? questionsData.filter(item => item.sheet === selectedSheet).length
            : questionsData.length;

        // 카테고리 정보 표시
        let categoryInfo = '';
        if (allSheetNames && allSheetNames.length > 0) {
            categoryInfo = ` (사용 가능한 카테고리: ${allSheetNames.join(', ')})`;
        }

        document.getElementById('results').innerHTML =
            `<div class="results-count">총 ${totalCount}개의 문제가 로드되었습니다. ${selectedSheet ? `(현재 카테고리: ${selectedSheet})` : ''}${categoryInfo} 검색어를 입력하여 검색해보세요.</div>`;
    } catch (error) {
        document.getElementById('categorySection').classList.remove('active');
        document.getElementById('results').innerHTML =
            `<div class="error">데이터를 읽는 중 오류가 발생했습니다: ${error.message}</div>`;
        document.getElementById('searchInput').disabled = true;
    }
}

// Excel 파일 처리 함수
function processExcelFile(fileData) {
    try {
        const data = new Uint8Array(fileData);
        const workbook = XLSX.read(data, { type: 'array' });

        // 모든 시트 읽기
        questionsData = [];
        allSheetNames = workbook.SheetNames;

        // 각 시트를 순회하며 데이터 읽기
        allSheetNames.forEach((sheetName, sheetIndex) => {
            const worksheet = workbook.Sheets[sheetName];
            const jsonData = XLSX.utils.sheet_to_json(worksheet, { header: 1 });
            const sheetData = parseExcelData(jsonData, sheetName);

            // 시트 이름을 포함하여 데이터 추가
            questionsData = questionsData.concat(sheetData);
        });

        // 초기화: 첫 번째 시트 선택
        selectedSheet = allSheetNames.length > 0 ? allSheetNames[0] : null;

        // 카테고리 선택 UI 생성
        createCategoryFilters();

        document.getElementById('searchInput').disabled = false;
        document.getElementById('cameraBtn').disabled = false;
        const totalCount = selectedSheet
            ? questionsData.filter(item => item.sheet === selectedSheet).length
            : questionsData.length;

        // 카테고리 정보 표시
        let categoryInfo = '';
        if (allSheetNames && allSheetNames.length > 0) {
            categoryInfo = ` (사용 가능한 카테고리: ${allSheetNames.join(', ')})`;
        }

        document.getElementById('results').innerHTML =
            `<div class="results-count">총 ${totalCount}개의 문제가 로드되었습니다. ${selectedSheet ? `(현재 카테고리: ${selectedSheet})` : ''}${categoryInfo} 검색어를 입력하여 검색해보세요.</div>`;
    } catch (error) {
        document.getElementById('categorySection').classList.remove('active');
        document.getElementById('results').innerHTML =
            `<div class="error">파일을 읽는 중 오류가 발생했습니다: ${error.message}</div>`;
        document.getElementById('searchInput').disabled = true;
    }
}


// 로드된 카테고리 데이터 캐시
let loadedCategories = {};

// CSV 파일 파싱 함수
function parseCSV(csvText, sheetName) {
    const lines = csvText.split('\n');
    const data = [];

    lines.forEach((line, index) => {
        if (!line.trim()) return; // 빈 줄 건너뛰기
        if (index === 0 && (line.includes('Question') || line.includes('질문'))) return; // 헤더 건너뛰기

        // 탭으로 구분된 형식 (TSV) 먼저 확인
        if (line.includes('\t')) {
            const parts = line.split('\t');
            if (parts.length >= 2) {
                const question = parts[0].trim();
                const answer = parts[1].trim();

                if (question && answer) {
                    data.push({
                        question: question,
                        answer: answer,
                        index: index + 1,
                        sheet: sheetName || '꽁꽁'
                    });
                }
                return;
            }
        }

        // "질문? 답" 형식으로 파싱 (기존 로직)
        const questionMarkIndex = line.lastIndexOf('?');
        if (questionMarkIndex === -1) return; // ? 가 없으면 건너뛰기

        const question = line.substring(0, questionMarkIndex + 1).trim();
        const answer = line.substring(questionMarkIndex + 1).trim();

        if (question && answer) {
            data.push({
                question: question,
                answer: answer,
                index: index + 1,
                sheet: sheetName || '올라올라(꼬로록)'
            });
        }
    });

    return data;
}

// 카테고리 데이터 로드 (지연 로딩)
async function loadCategoryData(categoryId, categoryName, filePath) {
    // 이미 로드된 경우 캐시에서 반환
    if (loadedCategories[categoryId]) {
        console.log(`✅ 캐시에서 ${categoryId} 로드`);
        return loadedCategories[categoryId];
    }

    try {
        console.log(`📥 ${categoryId} 로드 중...`);

        // filePath를 직접 사용 (metadata.json에서 전체 경로 제공)
        const response = await fetch(filePath);

        if (!response.ok) {
            throw new Error(`${filePath}를 찾을 수 없습니다.`);
        }

        let parsedData;
        // 파일 확장자 확인
        const extension = filePath.split('.').pop().toLowerCase();

        if (extension === 'csv') {
            // CSV 파일 파싱
            const csvText = await response.text();
            parsedData = parseCSV(csvText, categoryName || categoryId);
            console.log(`✅ ${filePath} 로드 완료: ${parsedData.length}개`);
        } else {
            // JSON 파일 파싱
            const jsonData = await response.json();
            parsedData = jsonData;
            console.log(`✅ ${filePath} 로드 완료: ${parsedData.length}개`);
        }

        loadedCategories[categoryId] = parsedData;
        return parsedData;
    } catch (error) {
        console.error(`❌ ${categoryId} 로드 실패:`, error);
        throw error;
    }
}

// 메타데이터 로드 및 카테고리 초기화
async function loadDefaultData() {
    document.getElementById('results').innerHTML = '<div class="loading">메타데이터를 로드하는 중...</div>';
    document.getElementById('searchInput').disabled = true;

    try {
        // metadata.json 로드
        console.log('📂 metadata.json 로드 중...');
        const response = await fetch('metadata.json');
        if (!response.ok) {
            throw new Error('metadata.json을 찾을 수 없습니다.');
        }
        const metadata = await response.json();

        // 카테고리 목록 저장
        allSheetNames = metadata.categories.map(cat => cat.name);
        selectedSheet = allSheetNames.length > 0 ? allSheetNames[0] : null;

        console.log(`✅ 메타데이터 로드: ${allSheetNames.length}개 카테고리`);

        // 첫 번째 카테고리 데이터 로드 (빠른 초기 로드)
        if (selectedSheet) {
            const categoryObj = metadata.categories.find(cat => cat.name === selectedSheet);
            if (categoryObj) {
                const categoryData = await loadCategoryData(categoryObj.id, categoryObj.name, categoryObj.file);
                questionsData = window.QplayCollect ? window.QplayCollect.withCollected(categoryData, categoryObj.name) : categoryData;
                window.questionsData = questionsData;
            }
        }

        // 카테고리 선택 UI 생성
        createCategoryFilters();

        document.getElementById('searchInput').disabled = false;
        document.getElementById('cameraBtn').disabled = false;
        const totalCount = selectedSheet
            ? questionsData.length
            : 0;

        // 카테고리 정보 표시
        let categoryInfo = '';
        if (allSheetNames && allSheetNames.length > 0) {
            categoryInfo = ` (사용 가능한 카테고리: ${allSheetNames.join(', ')})`;
        }

        document.getElementById('results').innerHTML =
            `<div class="results-count">총 ${metadata.total_items.toLocaleString()}개의 문제가 준비되어 있습니다. ${selectedSheet ? `(현재 카테고리: ${selectedSheet} - ${totalCount.toLocaleString()}개)` : ''}${categoryInfo} 검색어를 입력하여 검색해보세요.</div>`;

        // 검색 인덱스 구축 (Fast Search 활성화 시)
        if (window.buildSearchIndex) {
            window.buildSearchIndex();
        }

        // 다른 사용자들이 최근 모은 정답을 받아 검색 데이터에 섞는다 (밤 병합 전이라 족보 파일엔 아직 없는 문제).
        // 족보에 같은 문제가 잡히면 AI를 부르지 않으므로 요금·대기 시간이 함께 준다. 4분마다 새로 받음.
        const refreshShared = async () => {
            if (!window.QplayCollect || !window.QplayCollect.loadShared) return;
            if (!(await window.QplayCollect.loadShared())) return;
            const cat = metadata.categories.find(c => c.name === selectedSheet);
            if (!cat || !loadedCategories[cat.id]) return;
            questionsData = window.QplayCollect.withCollected(loadedCategories[cat.id], cat.name);
            window.questionsData = questionsData;
            console.log('[공유] 최근 수집 정답 반영:', questionsData.length - loadedCategories[cat.id].length, '개');
        };
        refreshShared();
        setInterval(refreshShared, 4 * 60 * 1000 + 5000);

        // 카테고리 변경 시 해당 데이터 로드
        window.onCategoryChange = async function (categoryName) {
            const categoryObj = metadata.categories.find(cat => cat.name === categoryName);
            if (categoryObj) {
                try {
                    document.getElementById('results').innerHTML = `<div class="loading">${categoryName} 데이터를 로드하는 중...</div>`;
                    const categoryData = await loadCategoryData(categoryObj.id, categoryObj.name, categoryObj.file);
                    questionsData = window.QplayCollect ? window.QplayCollect.withCollected(categoryData, categoryObj.name) : categoryData;
                    window.questionsData = questionsData;

                    // 검색 인덱스 재구축
                    if (window.buildSearchIndex) {
                        window.buildSearchIndex();
                    }

                    // 검색 수행
                    performSearch(true);
                } catch (error) {
                    document.getElementById('results').innerHTML =
                        `<div class="error">${categoryName} 데이터를 로드할 수 없습니다: ${error.message}</div>`;
                    console.error(error);
                }
            }
        };

    } catch (error) {
        console.error('데이터 로드 실패:', error);
        document.getElementById('results').innerHTML =
            `<div class="no-results" style="text-align: center; padding: 40px;">
                        <h3 style="margin-bottom: 20px; color: #000000;">Qplay 족보에 오신 것을 환영합니다!</h3>
                        <p style="font-size: 1.1em; margin-bottom: 15px;">데이터를 로드할 수 없습니다.</p>
                        <p style="color: #666;">metadata.json 파일이 필요합니다. 파일 구조: metadata.json, categories/*.json</p>
                        <p style="color: #999; font-size: 0.9em; margin-top: 20px;"><code>${error.message}</code></p>
                    </div>`;
        document.getElementById('searchInput').disabled = false;
        document.getElementById('cameraBtn').disabled = false;
        document.getElementById('categorySelect').disabled = false;
    }
}

// 페이지 로드 시 자동으로 기본 파일 로드 시도
window.addEventListener('DOMContentLoaded', function () {
    // 로컬 서버 환경인지 확인 (http:// 또는 https://로 시작하는지)
    if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
        // 웹 서버 환경에서는 자동 로드 시도 (JSON)
        loadDefaultData();
    } else {
        // file:// 프로토콜인 경우 안내 및 카테고리 초기화
        document.getElementById('results').innerHTML =
            `<div class="no-results" style="text-align: center; padding: 40px;">
                        <h3 style="margin-bottom: 20px; color: #667eea;">📚 Qplay 족보에 오신 것을 환영합니다!</h3>
                        <p style="font-size: 1.1em; margin-bottom: 15px;">데이터를 로드하려면 로컬 웹 서버를 사용해주세요.</p>
                        <p style="color: #666;">로컬 서버를 실행하려면 터미널에서 다음 명령어를 실행하세요:</p>
                        <p style="color: #999; font-size: 0.9em; margin-top: 20px;">💡 <code style="background: #f0f0f0; padding: 2px 6px; border-radius: 4px;">python -m http.server 8000</code></p>
                    </div>`;
        // 카테고리 섹션 표시 (로컬 파일이면 카테고리는 비활성)
        document.getElementById('categorySection').classList.remove('active');
    }
});

// Excel 데이터 파싱
function parseExcelData(jsonData, sheetName) {
    if (!jsonData || jsonData.length === 0) return [];

    const data = [];

    // 첫 번째 행이 헤더인지 확인
    const firstRow = jsonData[0];
    let hasHeader = false;
    let questionCol = 0;
    let answerCol = 1;

    // 자동으로 문제/답 컬럼 찾기
    if (firstRow && firstRow.length > 0) {
        const headers = firstRow.map(h => String(h || '').toLowerCase());

        // 헤더에서 문제/답 컬럼 찾기
        const questionKeywords = ['문제', 'question', '질문', '문항', '문제내용', '문항내용', '내용'];
        const answerKeywords = ['답', 'answer', '정답', '해답', '답안', '해설', '정답내용'];

        headers.forEach((h, idx) => {
            if (questionKeywords.some(k => h.includes(k))) {
                questionCol = idx;
                hasHeader = true;
            }
            if (answerKeywords.some(k => h.includes(k))) {
                answerCol = idx;
                hasHeader = true;
            }
        });

        // 헤더가 없으면 첫 번째 열을 문제, 두 번째 열을 답으로 간주
        if (!hasHeader) {
            questionCol = 0;
            answerCol = 1;
        }
    }

    // 데이터 행 처리
    const startRow = hasHeader ? 1 : 0;
    for (let i = startRow; i < jsonData.length; i++) {
        const row = jsonData[i];
        if (!row || row.length === 0) continue;

        const question = String(row[questionCol] || '').trim();
        const answer = String(row[answerCol] || '').trim();

        if (question) {
            data.push({
                question: question,
                answer: answer || '답이 없습니다.',
                index: i - startRow + 1,
                sheet: sheetName || '알 수 없음'
            });
        }
    }

    return data;
}

// Notification 표시 함수
function showNotification(message) {
    const notification = document.getElementById('notification');
    notification.textContent = message;
    notification.classList.add('show');

    // 2초 후 자동으로 사라지기
    setTimeout(() => {
        notification.classList.remove('show');
    }, 2000);
}

// 자동복사 기능
function copyToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(text).then(() => {
            showNotification('답이 복사되었습니다');
            return true;
        }).catch(err => {
            console.error('클립보드 복사 실패:', err);
            return false;
        });
    } else {
        // Fallback for older browsers
        const textArea = document.createElement('textarea');
        textArea.value = text;
        textArea.style.position = 'fixed';
        textArea.style.opacity = '0';
        document.body.appendChild(textArea);
        textArea.select();
        try {
            document.execCommand('copy');
            document.body.removeChild(textArea);
            showNotification('답이 복사되었습니다');
            return Promise.resolve(true);
        } catch (err) {
            document.body.removeChild(textArea);
            console.error('클립보드 복사 실패:', err);
            return Promise.resolve(false);
        }
    }
}

// 카메라 관련 변수
let cameraStream = null;
let cameraModal = null;
let cameraVideo = null;
let cameraBtn = null;
let cameraCaptureBtn = null;
let cameraCloseBtn = null;
let cameraLoading = null;
let cameraContinueCheckbox = null;
let cameraMinimizeBtn = null;
let cameraMaximizeBtn = null;
let cameraCloseBtnHeader = null;

// 드래그 관련 변수
let isDragging = false;
let dragStartX = 0;
let dragStartY = 0;
let modalStartLeft = 0;
let modalStartTop = 0;

// 영역 선택 관련 변수
let isSelecting = false;
let selectionStart = { x: 0, y: 0 };
let selectionEnd = { x: 0, y: 0 };
let selectionBox = null;

// 자동 캡처 관련 변수
let autoCaptureInterval = null;
let isAutoCaptureMode = false;
let lastOCRText = '';

// ===== 보기 역추적 / 족보에 없는 문제 수집 (js/choice-collector.js) =====
let presetSearchResults = null;
let lastRawOcrText = '';

// ===== 족보에 없는 문제 → AI에게 물어보기 (api/ask.js) =====
// 보기가 있으면(OX·객관식) Jev, 주관식이면 Claude가 답한다. 결과는 '🤖 AI 추정'으로 따로 표시.
const AI_ENDPOINT = 'https://qplay-search.vercel.app/api/ask';
let lastAiKey = '';
let lastAiHtml = '';
let lastAiQuestion = '';
let lastAiSheet = '';
let lastAiChoices = '';
let lastAiTime = 0;
let aiTypeTimer = null;

// 화면 인식이 깨진 글("방 정 보 ㅣ 000043000 서 바 을 라")을 AI에게 보내면 엉뚱한 답이 나온다 → 깨끗한 글만 보낸다
function looksGarbled(text, isChoice = false) {
    const t = String(text || '');
    const compact = t.replace(/\s/g, '');
    if (!compact) return true;
    const hangul = (compact.match(/[가-힣]/g) || []).length;
    const latin = (compact.match(/[a-zA-Z]/g) || []).length;
    const jamo = (compact.match(/[ㄱ-ㅎㅏ-ㅣ]/g) || []).length;
    const garbage = (compact.match(/[^가-힣ㄱ-ㅎa-zA-Z0-9?？.,'"‘’“”()<>\[\]〈〉《》『』「」!~·:%/\-+ㆍ]/g) || []).length;
    // 000043000 같은 숫자 덩어리 (100000원 같은 정상 숫자는 통과)
    if (/\d{7,}/.test(compact)) return true;
    // 낱자 모음(ㅣ ㅡ)은 깨진 글의 신호. 자음(ㄱ, ㄴ)은 '보기 ㄱ, ㄴ' 같은 정상 문제에도 쓰여서 많을 때만 본다
    const vowelJamo = (compact.match(/[ㅏ-ㅣ]/g) || []).length;
    if (vowelJamo >= (isChoice ? 1 : 2) || jamo - vowelJamo >= 6) return true;
    if (garbage / compact.length > (isChoice ? 0.15 : 0.1)) return true;
    if (!isChoice && hangul < 4 && latin < 8) return true;
    if (isChoice && hangul + latin + (jamo - vowelJamo) + (compact.match(/\d/g) || []).length < compact.length * 0.6) return true;
    // 대기실·방 목록 화면 ("큐플 버디 방정보 PLAVING 블랙리스트 성별 아이디 서바이벌 올라올라")
    if (/방정보|블랙리스트|서바이벌|PLA[VY]ING|성별아이디|게임이종료|랭킹|에관한(관한)?문+제/i.test(compact)) return true;
    // 영문·숫자가 뒤섞인 덩어리("Za|2it", "H'EE2", "32142)")는 한글이 깨져 읽힌 것
    const tokens = t.split(/\s+/).filter(Boolean);
    const mixed = tokens.filter(w => /[a-zA-Z]/.test(w) && /\d/.test(w) && w.length >= 4).length;
    const symbolic = tokens.filter(w => /[|{}」€]|[a-zA-Z]'[a-zA-Z]/.test(w)).length;
    if (isChoice ? (mixed + symbolic) >= 1 : (mixed >= 1 || symbolic >= 2)) return true;
    return false;
}

// 한글 보기들 사이에 한글 없는 보기("387", "314")가 끼어 있으면 깨져 읽힌 것
function choicesLookMixedUp(opts) {
    if (opts.length < 3) return false;
    const withHangul = opts.filter(o => /[가-힣]/.test(o)).length;
    return withHangul >= opts.length - 2 && withHangul < opts.length;
}

// 보기가 '멀쩡한 한글처럼 보이지만 잘못 읽힌 것'인지: 족보에 한 번도 안 나온 두 글자 조합이 절반 이상이면 의심
// (2026-11-16 실사용: '여쭈다'를 '여푸디 n'으로 읽어 Jev가 남은 보기 중 '청하다'를 골라 틀림. 사진으로 본 Claude는 '여쭈다'로 맞힘)
// 측정: 아직 족보에 없는 실제 정답 971개 중 5%만 의심(그중 대부분은 실제로 깨진 답)
let jokboBigrams = null;
let jokboBigramsFor = null;
function knownBigrams() {
    if (jokboBigrams && jokboBigramsFor === questionsData) return jokboBigrams;
    const set = new Set();
    for (const item of questionsData || []) {
        const text = String(item.question || '') + ' ' + String(item.answer || '');
        const words = text.match(/[가-힣]+/g) || [];
        for (const w of words) for (let i = 0; i < w.length - 1; i++) set.add(w.slice(i, i + 2));
    }
    jokboBigrams = set;
    jokboBigramsFor = questionsData;
    return set;
}
// 'latin': 한글 뒤에 영문 한 글자 조각 ('여푸디 n') → 이것 하나만으로 잘못 읽힌 것
// 'unseen': 족보에 없는 두 글자 조합이 절반 이상 → '개버딘'·'심석희' 같은 이름도 걸리므로 보기 2개 이상일 때만 잘못 읽힌 것으로 본다
// (2026-11-16 실제 캡처 18장: 보기 하나만 걸린 3장은 모두 멀쩡한 화면이었는데 사진으로 넘어감)
function choiceLooksMisread(choice) {
    const t = String(choice || '');
    if (/[가-힣]\s+[a-zA-Z]$|^[a-zA-Z]\s+[가-힣]/.test(t.trim())) return 'latin';
    const known = knownBigrams();
    if (known.size < 10000) return ''; // 족보가 아직 안 읽혔으면 판단하지 않음
    const words = t.replace(/\s+/g, '').match(/[가-힣]+/g) || [];
    let all = 0, unseen = 0;
    for (const w of words) for (let i = 0; i < w.length - 1; i++) { all++; if (!known.has(w.slice(i, i + 2))) unseen++; }
    return all >= 2 && unseen >= 1 && unseen / all >= 0.5 ? 'unseen' : '';
}

function aiQuestionClean(q) {
    if (!q || looksGarbled(q.question)) return false;
    const opts = Object.values(q.choices || {});
    if (choicesLookMixedUp(opts)) return false;
    const flags = opts.map(choiceLooksMisread);
    if (flags.includes('latin') || flags.filter(f => f === 'unseen').length >= 2) {
        console.log('[AI] 보기가 잘못 읽힌 듯:', opts.filter((o, i) => flags[i]));
        return false;
    }
    return opts.every(c => !looksGarbled(c, true));
}

// 글자로는 못 믿겠지만 문제 화면은 맞아 보일 때 → 캡처 사진을 AI에게 보여준다 (askAiVision)
function looksLikeQuestionScreen(raw) {
    const t = String(raw || '');
    const compact = t.replace(/\s/g, '');
    if (/정[답담][은는]/.test(compact)) return false;                         // 정답 발표 화면
    if (/방정보|블랙리스트|서바이벌|PLA[VY]ING|성별아이디|게임이종료|랭킹|에관한(관한)?문+제/i.test(compact)) return false; // 대기실·랭킹·안내
    return /문제/.test(compact) || /[?？]/.test(t);
}

function visionFallback(reason, q) {
    if (!looksLikeQuestionScreen(lastRawOcrText) || !lastCaptureCanvas) {
        console.log('[AI] ' + reason + ' → 문제 화면이 아니라서 묻지 않음:', q);
        return null;
    }
    console.log('[AI] ' + reason + ' → 캡처 사진으로 물어봄:', q);
    return { vision: true, question: (q && q.question) || '' };
}

function aiQuestionFromOcr(fallbackText) {
    const q = aiQuestionFromOcrRaw(fallbackText);
    if (!q) return visionFallback('문제를 글자로 못 읽음', null);
    const n = Object.keys(q.choices || {}).length;
    // 보기가 덜 읽혔으면(1~3개) 정답 보기가 빠졌을 수 있다 (리눅스 마스코트: '펭귄'이 안 읽혀 '여우'를 고름) → 사진으로
    if (n > 0 && n < 4) return visionFallback('보기가 덜 읽힘', q);
    // 올라올라는 늘 4지선다 → 보기 없이 글자로 물으면 "정확한 문장은?"처럼 답할 수 없는 문제가 된다 (2026-11-15 로그)
    if (n === 0 && selectedSheet === '올라올라(꼬로록)') return visionFallback('보기가 안 읽힘', q);
    if (!aiQuestionClean(q)) return visionFallback('화면 인식이 깨짐', q);
    return q;
}

// 화면 테두리·버튼 조각이 붙어 읽힌 것 떼기: 보기 끝 "탈춤 |", "칠레 /", "중국 ㄱ", "베이스노트 :", 문제 앞 "= 즈", ": "
function trimOcrEdges(text, isChoice) {
    let t = String(text || '').trim();
    t = t.replace(/^[\s=:;|/\_~>\-'"`.,·]+/, '');
    if (!isChoice) t = t.replace(/^(?:[가-힣ㄱ-ㅎ]{1,2}\s*[=:|]\s*)+/, ''); // "즈 = ", "르2 군제 10] " 같은 머리 부스러기
    // 끝에 공백 뒤 붙은 1~2글자 조각 ("중국 ㄱ") — 단 "ㄱ, ㄴ" 같은 보기 목록은 그대로
    t = t.replace(/(?:(?<![,，])\s+[ㄱ-ㅎㅏ-ㅣ|/\_~>\-:;'"`.,·]{1,2})+\s*$/, '');
    if (!isChoice) t = t.replace(/([?？])\s*\S{1,3}$/, '$1'); // 물음표 뒤 부스러기 ("…것은? 즈")
    t = t.replace(/[\s|/\_~>\-:;'"`,·]+$/, '');
    // 짝 없는 여는 괄호 꼬리 ("스크래치 (")
    if (/[(\[]$/.test(t)) t = t.replace(/\s*[(\[]$/, '');
    return t.trim();
}

function aiQuestionFromOcrRaw(fallbackText) {
    const parsed = window.QplayCollect && window.QplayCollect.parseQuestion
        ? window.QplayCollect.parseQuestion(lastRawOcrText) : null;
    if (parsed && parsed.body) {
        const choices = {};
        for (const [k, v] of Object.entries(parsed.choices || {})) {
            const c = trimOcrEdges(v, true);
            if (c) choices[k] = c;
        }
        return { question: trimOcrEdges(parsed.body, false) || parsed.body, choices };
    }
    // 문제 화면으로 못 읽었으면: 물음표가 있는 질문만 (정답·안내 화면에 AI를 부르지 않도록)
    if (/정\s*[답담]\s*[은는]/.test(lastRawOcrText)) return null;
    const q = String(fallbackText || '').split('|CHOICES|')[0].trim();
    return q && /[?？]/.test(q) ? { question: q, choices: {} } : null;
}

const AI_SAME_QUESTION = 75; // 이 점수 이상이면 족보에 있는 문제로 보고 AI를 부르지 않는다

function stripQuizTail(q) {
    return String(q || '')
        .replace(/맞으면\s*[0Oo]\s*[,.]?\s*틀리면\s*[Xx×].*$/, '')
        .replace(/[^?？]*에\s*관한\s*문제(입니다|이다)\.?/g, '')
        .trim();
}

// 보기가 있으면 족보 답이 보기 중에 있어야 같은 문제로 본다 ("다음 중 …아닌 것은?"처럼 질문은 같고 보기만 다른 문제가 많다)
function answerInChoices(answer, choices, sim) {
    const opts = Object.values(choices || {});
    if (opts.length < 2) return true;
    const a = String(answer || '').replace(/\s*-[^-]{1,12}-\s*$/, '');
    return opts.some(o => sim(a, o) >= 80);
}

// 족보 1~5등 중 화면 문제와 '같은 문제'를 찾는다 (없으면 null)
function jokboMatch(question, results, choices) {
    const sim = window.QplayCollect && window.QplayCollect.questionSimilarity;
    if (!sim) return (results && results[0]) || null;
    const q = stripQuizTail(question);
    let best = 0;
    for (const r of (results || []).slice(0, 5)) {
        const score = sim(q, stripQuizTail(r.question));
        best = Math.max(best, score);
        if (score >= AI_SAME_QUESTION && answerInChoices(r.answer, choices, sim)) {
            console.log('[AI] 족보에 같은 문제가 있어 AI는 안 부름 (유사도', score + '):', r.question, '→', r.answer);
            return r;
        }
    }
    console.log('[AI] 족보 최고 유사도', best, '→ AI에게 물어봄');
    return null;
}

function jokboHasQuestion(question, results, choices) {
    return !!jokboMatch(question, results, choices);
}

// ===== 꽁꽁 자동복사 =====
// 예전엔 족보 검색 1등을 무조건 복사해서, 족보에 없는 문제면 엉뚱한 단어가 복사됐다.
// 이제: 족보에 같은 문제가 있으면 그 답, 없으면 AI 답(한글)만 복사한다.
let suppressSearchAutoCopy = false;

function cleanCopyAnswer(answer) {
    return String(answer || '')
        .replace(/\s*-[^-]{1,12}-\s*$/, '')   // 닉네임 꼬리 "-차니-"
        .replace(/^\d+\.\s*/, '')              // AI 객관식 "4. "
        .replace(/[\s|/\_~>-]+$/, '')
        .trim();
}

function autoCopyIfKkong(answer, source) {
    if (!autoCopyEnabled || selectedSheet !== '꽁꽁') return;
    const text = cleanCopyAnswer(answer);
    if (!text || !/[가-힣0-9]/.test(text) || /[a-zA-Z]/.test(text) && /[가-힣]/.test(text)) {
        console.log('[복사] 한글 답이 아니라서 복사 안 함:', answer);
        return;
    }
    console.log('[복사]', source, text);
    tryCopyNow(text);
}

// 브라우저는 창이 선택(포커스)돼 있을 때만 클립보드 복사를 허락한다.
// AI 답은 1~3초 뒤에 오는데 그사이 게임 창을 누르면 복사가 거부됨 → 기억해 뒀다가 이 창으로 돌아오는 순간 복사
let pendingCopyText = '';
let pendingCopyTime = 0;
async function tryCopyNow(text) {
    let ok = false;
    try {
        if (document.hasFocus() && navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
            ok = true;
        }
    } catch (e) { console.log('[복사] 거부됨:', e && e.message); }
    if (ok) {
        pendingCopyText = '';
        showNotification('답이 복사되었습니다');
        return;
    }
    pendingCopyText = text;
    pendingCopyTime = Date.now();
    const box = document.getElementById('aiAnswer');
    if (box && !box.querySelector('.ai-copy-pending')) {
        box.insertAdjacentHTML('beforeend', '<div class="result-answer ai-weak ai-copy-pending"><small>📋 답을 누르면 복사돼요</small></div>');
    }
}
window.addEventListener('focus', () => {
    if (!pendingCopyText || Date.now() - pendingCopyTime > 30000) return;
    const text = pendingCopyText;
    pendingCopyText = '';
    navigator.clipboard.writeText(text).then(() => {
        showNotification('📋 복사했어요: ' + text);
        document.querySelectorAll('.ai-copy-pending').forEach(el => el.remove());
    }).catch(() => { pendingCopyText = text; });
});

function renderAiBox(html, keep = true) {
    if (keep) lastAiHtml = html;
    const resultsDiv = document.getElementById('results');
    if (!resultsDiv) return;
    let box = document.getElementById('aiAnswer');
    if (!box) {
        box = document.createElement('div');
        box.id = 'aiAnswer';
        box.className = 'result-item ai-answer';
        resultsDiv.prepend(box);
    }
    box.innerHTML = html;
}

const AI_SURE = 80; // OX: Jev 확신(confidence)이 이보다 낮으면 Claude(Opus)에게 한 번 더 묻는다
const AI_SURE_CHOICE = 70; // 보기 문제: Jev가 고른 보기의 확률이 이보다 낮으면 Claude(Opus 빠른 모드)에게 한 번 더 묻는다
const AI_VISION_BELOW = 30; // Jev 확신이 이보다 낮으면(거의 찍음) 글자 대신 캡처 사진으로 다시 확인 ('2PM'을 '204'로 읽었을 때 7%)

// AI 답 줄: 누르면 답만 복사 (브라우저는 자동복사를 막을 때가 많아서, 누르는 건 항상 허용됨)
function aiAnswerRow(label, data, weak) {
    const copy = cleanCopyAnswer(data.answer);
    return `<div class="result-answer ai-copyable${weak ? ' ai-weak' : ''}" data-copy="${escapeHtml(copy).replace(/"/g, '&quot;')}" title="누르면 복사">`
        + `<small class="ai-who">${label}</small> ${escapeHtml(data.answer)}${weak ? ' <small>(참고만)</small>' : ''} <small class="ai-copy-hint">📋</small></div>`;
}

// ===== AI 모드 (비밀번호) =====
// 여러 사람이 같이 쓰는 사이트라, 비밀번호를 아는 사람만 AI 답을 본다. 비밀번호 검사는 서버(api/ask.js)가 한다.
const AI_PASS_KEY = 'qplay:ai:pass';
const AI_MODE_KEY = 'qplay:ai:on';

function readLocal(key) { try { return localStorage.getItem(key) || ''; } catch (e) { return ''; } }
function writeLocal(key, value) { try { value ? localStorage.setItem(key, value) : localStorage.removeItem(key); } catch (e) { /* 저장 불가(사생활 보호 모드 등) */ } }

let aiPass = readLocal(AI_PASS_KEY);
let aiModeOn = !!aiPass && readLocal(AI_MODE_KEY) === '1';

function updateAiModeBtn() {
    const btn = document.getElementById('aiModeBtn');
    if (!btn) return;
    btn.textContent = aiModeOn ? '🤖 AI 켜짐' : '🤖 AI 꺼짐';
    btn.classList.toggle('on', aiModeOn);
    btn.title = aiModeOn ? '족보에 없는 문제를 AI가 추정해요. 누르면 꺼져요.' : '누르고 비밀번호를 넣으면 족보에 없는 문제를 AI가 추정해요.';
}

function setAiMode(on) {
    aiModeOn = on;
    writeLocal(AI_MODE_KEY, on ? '1' : '');
    updateAiModeBtn();
    if (!on) {
        document.getElementById('aiAnswer')?.remove();
        lastAiKey = ''; lastAiHtml = '';
    }
    if (typeof performSearch === 'function' && currentSearchTerm) performSearch(true); // 'AI에게 물어보기' 버튼 보이기/숨기기
}

function openAiPasswordModal(onSuccess) {
    document.getElementById('aiPassModal')?.remove();
    const wrap = document.createElement('div');
    wrap.id = 'aiPassModal';
    wrap.className = 'ai-pass-modal';
    wrap.innerHTML = `
        <form class="ai-pass-box">
            <div class="ai-pass-title">🤖 AI 모드 켜기</div>
            <div class="ai-pass-desc">족보에 없는 문제를 AI가 추정해 줘요. 비밀번호를 넣어 주세요.</div>
            <input type="password" class="ai-pass-input" autocomplete="current-password" placeholder="비밀번호">
            <div class="ai-pass-error"></div>
            <div class="ai-pass-actions">
                <button type="button" class="ai-pass-cancel">취소</button>
                <button type="submit" class="ai-pass-ok">켜기</button>
            </div>
        </form>`;
    document.body.appendChild(wrap);
    const input = wrap.querySelector('.ai-pass-input');
    const err = wrap.querySelector('.ai-pass-error');
    const ok = wrap.querySelector('.ai-pass-ok');
    const close = () => wrap.remove();
    wrap.querySelector('.ai-pass-cancel').addEventListener('click', close);
    wrap.addEventListener('click', e => { if (e.target === wrap) close(); });
    wrap.querySelector('form').addEventListener('submit', async e => {
        e.preventDefault();
        const pass = input.value;
        if (!pass) return;
        ok.disabled = true;
        err.textContent = '확인하는 중…';
        try {
            const r = await fetch(AI_ENDPOINT, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ verify: true, pass })
            });
            if (r.ok) {
                aiPass = pass;
                writeLocal(AI_PASS_KEY, pass);
                close();
                setAiMode(true);
                showNotification('🤖 AI 모드를 켰어요');
                if (onSuccess) onSuccess();
                return;
            }
            err.textContent = r.status === 429 ? '너무 많이 시도했어요. 1분 뒤 다시 해 주세요.' : '비밀번호가 맞지 않아요.';
        } catch (e2) {
            err.textContent = 'AI 서버에 연결하지 못했어요.';
        }
        ok.disabled = false;
        input.select();
    });
    input.focus();
}

function toggleAiMode() {
    if (aiModeOn) {
        setAiMode(false);
        showNotification('AI 모드를 껐어요');
    } else if (aiPass) {
        setAiMode(true); // 이 브라우저에 이미 맞는 비밀번호가 있음
        showNotification('🤖 AI 모드를 켰어요');
    } else {
        openAiPasswordModal();
    }
}

function initAiModeButton() {
    if (document.getElementById('aiModeBtn')) return;
    const btn = document.createElement('button');
    btn.id = 'aiModeBtn';
    btn.type = 'button';
    btn.className = 'ai-mode-btn';
    btn.addEventListener('click', toggleAiMode);
    const report = document.getElementById('reportBtn');          // 기본 화면: 헤더 버튼 줄
    const autoJokbo = document.getElementById('autoJokboCheckbox'); // 심플 화면: 체크박스 줄
    if (report) report.parentNode.insertBefore(btn, report);
    else if (autoJokbo) autoJokbo.closest('.auto-copy-checkbox').after(btn);
    else return;
    updateAiModeBtn();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initAiModeButton);
else initAiModeButton();

// ===== 캡처 사진으로 AI에게 묻기 (화면 인식이 깨졌을 때) =====
let lastCaptureCanvas = null;
let lastVisionTime = 0;
let lastVisionRaw = '';
let lastNotQuizRaw = '';
let lastNotQuizTime = 0;
const VISION_INTERVAL_MS = 10000; // 같은 문제에 사진을 계속 보내지 않게 (요금)

function rememberCapture(canvas) {
    try {
        const scale = Math.min(1, 1024 / canvas.width);
        const c = lastCaptureCanvas || document.createElement('canvas');
        c.width = Math.round(canvas.width * scale);
        c.height = Math.round(canvas.height * scale);
        c.getContext('2d').drawImage(canvas, 0, 0, c.width, c.height);
        lastCaptureCanvas = c;
    } catch (e) { /* 캡처 보관 실패는 무시 */ }
}

// ===== 확신 있는 AI 답 저장 (이 브라우저) =====
// Jev 확신 80%+, Jev·Claude 일치, 사진으로 읽은 답은 저장해 두고 같은 문제가 다시 나오면 AI를 부르지 않는다
// v1엔 깨진 글자끼리 '일치'한 오답, v2엔 '누르면 복사' 이전 모양이 저장돼 있어 비움
const AI_CACHE_KEY = 'qplay:ai:cache:v3';
try { localStorage.removeItem('qplay:ai:cache:v1'); localStorage.removeItem('qplay:ai:cache:v2'); } catch (e) { /* 무시 */ }
const AI_CACHE_MAX = 3000;
let aiCache = null;
function aiCacheKey(q) {
    const norm = t => String(t || '').replace(/[^0-9A-Za-z가-힣]/g, '');
    const opts = Object.values(q.choices || {}).map(norm).sort().join('|');
    return selectedSheet + '|' + norm(stripQuizTail(q.question)) + '|' + opts;
}
function aiCacheLoad() {
    if (aiCache) return aiCache;
    try { aiCache = JSON.parse(localStorage.getItem(AI_CACHE_KEY) || '{}'); } catch (e) { aiCache = {}; }
    return aiCache;
}
function aiCacheGet(q) {
    const c = aiCacheLoad();
    const v = c[aiCacheKey(q)];
    if (!v) return null;
    return typeof v === 'string' ? { html: v, answer: '' } : v; // 예전 저장분은 글자만
}
function aiCachePut(q, html, answer = '') {
    const c = aiCacheLoad();
    c[aiCacheKey(q)] = { html, answer };
    const keys = Object.keys(c);
    if (keys.length > AI_CACHE_MAX) keys.slice(0, keys.length - AI_CACHE_MAX).forEach(k => delete c[k]);
    try { localStorage.setItem(AI_CACHE_KEY, JSON.stringify(c)); } catch (e) { /* 저장 불가 */ }
}

// 방금 답한 문제와 같은 문제인지 (화면 인식이 깨진 같은 문제에 또 묻지 않도록)
let lastAnsweredQ = '';
let lastAnsweredTime = 0;
function markAnswered(question) { lastAnsweredQ = question || ''; lastAnsweredTime = Date.now(); }
function recentAnswerFor(question) {
    if (!lastAiHtml || !lastAnsweredTime) return false;
    const age = Date.now() - lastAnsweredTime;
    // 답이 나온 지 8초도 안 됐으면 같은 문제다 (문제는 보통 20초 넘게 걸림).
    // 같은 문제가 한 번 깨져 읽혀 사진으로 또 묻다가 맞는 답(타지마할→인도 100%)을 틀린 답(이집트)으로 덮어쓴 일이 있었음
    if (age < 8000) return true;
    const sim = window.QplayCollect && window.QplayCollect.questionSimilarity;
    if (question && sim && lastAnsweredQ) return age < 20000 && sim(question, lastAnsweredQ) >= 60;
    return age < 12000; // 문제 글을 아예 못 읽었으면 방금(12초 안) 답한 문제로 본다
}

// ===== 사진 읽기 엔진 =====
// AI_JEV_VISION: true면 OX·올라올라는 Jev가 먼저 사진을 본다 (0.2초·약 0.07원, 2026-11-14 시험 3/3 정답).
// Jev 확신이 낮거나 실패하면 Claude 사진(1.5~4초·약 0.3원)으로 다시 묻는다.
// 되돌리기: 아래 값을 false로 바꾸면 예전처럼 Claude 사진만 쓴다. (git 태그 before-jev-vision = 넣기 전 상태)
const AI_JEV_VISION = true;
// Jev 사진 확신이 이보다 낮으면 Claude 사진으로. (실사용 2026-11-14: 0.8 이상은 다 정답, 0.67에서 타지마할→이집트 오답 → 0.6에서 올림)
const JEV_VISION_SURE = 0.8;

// 캡처를 JPEG로. Jev는 가로·세로 모두 280px 이상이어야 해서 작은 캡처는 여백을 붙인다
function captureDataUrl(minSide = 0) {
    if (!lastCaptureCanvas) return null;
    try {
        const src = lastCaptureCanvas;
        if (!minSide || (src.width >= minSide && src.height >= minSide)) return src.toDataURL('image/jpeg', 0.8);
        const c = document.createElement('canvas');
        c.width = Math.max(src.width, minSide);
        c.height = Math.max(src.height, minSide);
        const g = c.getContext('2d');
        g.fillStyle = '#000';
        g.fillRect(0, 0, c.width, c.height);
        g.drawImage(src, 0, 0);
        return c.toDataURL('image/jpeg', 0.8);
    } catch (e) { return null; }
}

async function postVision(image, extra = {}) {
    const r = await fetch(AI_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sheet: selectedSheet, image, pass: aiPass, ...extra })
    });
    return { r, data: await r.json().catch(() => ({})) };
}

// q: 화면 인식으로 읽은 문제(보기 글자를 답에 붙이는 데 씀, 없어도 됨)
// onPartial(jevData): Jev 사진 답이 자신 없을 때 Claude 사진을 기다리는 동안 먼저 보여주기 (답이 늦어 보이지 않게)
// skipJev: 글자로 물은 Jev가 이미 자신 없다고 한 문제 → Jev에게 사진으로 또 묻지 않고 바로 Claude 사진 (2026-11-15 로그: 한 문제에 3번 나감)
async function askVisionSmart(q, onPartial, skipJev = false) {
    if (!skipJev && AI_JEV_VISION && (selectedSheet === 'ox,xo' || selectedSheet === '올라올라(꼬로록)')) {
        const jimg = captureDataUrl(280);
        const j = jimg ? await postVision(jimg, { engine: 'jev' }).catch(() => null) : null;
        // Jev가 '퀴즈 화면이 아님'이라고 했으면 Claude 사진도 부르지 않는다 (대기실·정답 발표 화면에 요금 나가던 것)
        if (j && j.data && j.data.error === 'not-quiz') return j;
        if (j && j.r.ok && j.data.ok) {
            const n = j.data.choice;
            const txt = q && q.choices && q.choices[n];
            j.data.answer = selectedSheet === 'ox,xo' ? n : (txt && !looksGarbled(txt, true) ? `${n}. ${txt}` : `${n}번`);
            // 퀴즈 화면인지 애매하면(70% 미만) 답 확신이 높아도 Claude 사진으로 확인한다
            const screenOk = typeof j.data.screen !== 'number' || j.data.screen >= 0.7;
            if (screenOk && typeof j.data.confidence === 'number' && j.data.confidence >= JEV_VISION_SURE) return j;
            if (onPartial) { try { onPartial(j.data); } catch (e) { /* 표시 실패 무시 */ } }
        }
        if (j && j.data && j.data.error === 'bad-password') return j;
        console.log('[AI] Jev 사진 확신 낮음/실패 → Claude 사진으로:', j && j.data);
    }
    const img = captureDataUrl(0);
    return img ? postVision(img) : null;
}

function visionLabel(data) {
    if (data.model === 'jev-vision') return `📷 Jev ${typeof data.confidence === 'number' ? Math.round(data.confidence * 100) + '%' : ''}`.trim();
    return '📷 Claude';
}

async function askAiVision(q) {
    if (!aiModeOn || !lastCaptureCanvas || !selectedSheet) return;
    if (recentAnswerFor(q && q.question)) {
        // 이미 답이 떠 있는 문제가 잠깐 깨져 읽힌 것 → 사진을 다시 보내지 않는다 (느려지고 요금도 나감)
        renderAiBox(lastAiHtml);
        return;
    }
    const now = Date.now();
    // 같은 화면(원본 OCR이 비슷함)이면 30초 동안 다시 보내지 않는다
    const sim = window.QplayCollect && window.QplayCollect.questionSimilarity;
    const raw = String(lastRawOcrText || '').slice(0, 200);
    const sameScreen = sim && lastVisionRaw && now - lastVisionTime < 30000 && sim(raw, lastVisionRaw) >= 70;
    // 방금 '퀴즈 아님'이던 화면이면 1분간 다시 안 보낸다. 단 글자 길이도 비슷해야 같은 화면으로 본다
    // (비슷함 점수는 '한쪽이 다른 쪽에 들어 있으면' 높게 나와서, 메뉴 글자만 읽힌 안내 화면 뒤에
    //  메뉴+문제 글이 함께 읽힌 진짜 문제 화면까지 같은 화면으로 보고 건너뛸 수 있었음)
    const sameLength = lastNotQuizRaw && Math.abs(raw.length - lastNotQuizRaw.length) <= Math.max(raw.length, lastNotQuizRaw.length) * 0.3;
    if (sim && lastNotQuizRaw && sameLength && now - lastNotQuizTime < 60000 && sim(raw, lastNotQuizRaw) >= 70) return;
    if (now - lastVisionTime < VISION_INTERVAL_MS || sameScreen) {
        if (lastAiHtml) renderAiBox(lastAiHtml); // 결과창이 새로 그려졌으면 이전 답을 다시 붙인다
        return;
    }
    lastVisionTime = now;
    lastVisionRaw = raw;
    const key = 'vision|' + now;
    lastAiKey = key;
    lastAiHtml = '';
    renderAiBox('<div class="result-sheet"><span class="sheet-tag ai-tag">🤖 AI 추정</span></div><div class="result-answer">📷 글자가 흐려서 화면 사진으로 확인하는 중…</div>', false);
    try {
        const res = await askVisionSmart(q, jd => {
            if (key !== lastAiKey) return;
            renderAiBox('<div class="result-sheet"><span class="sheet-tag ai-tag">🤖 AI 추정 · 📷 사진으로 읽음</span></div>'
                + `<div class="result-question">${escapeHtml((q && q.question) || '')}</div>`
                + aiAnswerRow(visionLabel(jd), jd, true)
                + '<div class="result-answer ai-weak"><small class="ai-who">📷 Claude</small> 확인하는 중…</div>', false);
        });
        if (!res) return;
        const { r, data } = res;
        if (key !== lastAiKey) return;
        if (data.error === 'bad-password') { aiPass = ''; writeLocal(AI_PASS_KEY, ''); setAiMode(false); return; }
        // 퀴즈 화면이 아니었음(대기실·순위·문제 넘어가는 중) → 칸을 지우고, '이 화면'만 1분간 다시 안 보낸다.
        // (다른 화면은 바로 물을 수 있게 간격 기록은 푼다 — 막으면 곧이어 나온 진짜 문제에 답이 안 나옴)
        if (data.error === 'not-quiz') {
            document.getElementById('aiAnswer')?.remove();
            lastNotQuizRaw = raw; lastNotQuizTime = Date.now();
            lastVisionTime = 0; lastVisionRaw = '';
            return;
        }
        if (!r.ok || !data.ok) {
            renderAiBox('<div class="result-sheet"><span class="sheet-tag ai-tag">🤖 AI 추정</span></div><div class="result-answer ai-weak">AI가 답하지 못했어요.</div>');
            return;
        }
        // 같은 문제를 이어서 글자로 다시 묻지 않도록
        lastAiQuestion = data.question || (q && q.question) || ''; lastAiSheet = selectedSheet; lastAiTime = Date.now();
        lastAiChoices = (data.choices || []).join(' ');
        renderAiBox('<div class="result-sheet"><span class="sheet-tag ai-tag" title="화면 인식이 흐려서 캡처 사진을 AI가 직접 보고 답했어요.">🤖 AI 추정 · 📷 사진으로 읽음</span></div>'
            + `<div class="result-question">${escapeHtml(data.question || (q && q.question) || '')}</div>`
            + aiAnswerRow(visionLabel(data), data, false));
        markAnswered(data.question || (q && q.question));
        if (data.question) aiCachePut({ question: data.question, choices: Object.assign({}, data.choices || []) }, lastAiHtml, data.answer);
        autoCopyIfKkong(data.answer, 'AI(사진)');
        noteAiAnswer(data.question || (q && q.question), data.choices, data, visionLabel(data));
    } catch (e) {
        if (key === lastAiKey) renderAiBox('<div class="result-sheet"><span class="sheet-tag ai-tag">🤖 AI 추정</span></div><div class="result-answer ai-weak">AI 서버에 연결하지 못했어요.</div>');
    }
}

async function postAi(q, extra = {}) {
    const r = await fetch(AI_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sheet: selectedSheet, question: q.question, choices: q.choices || {}, pass: aiPass, ...extra })
    });
    const data = await r.json().catch(() => ({}));
    return { r, data };
}

function sameChoices(a, b, sim) {
    if (!a && !b) return true;   // 주관식·OX (보기 없음)
    if (!a || !b) return false;
    return sim(a, b) >= 85;
}

async function askAi(q, manual = false) {
    if (!aiModeOn) return; // AI 모드가 꺼져 있으면 아무것도 묻지 않는다 (요금 0)
    if (!q || !q.question || !selectedSheet) return;
    const key = selectedSheet + '|' + q.question + '|' + JSON.stringify(q.choices || {});
    // 자동 캡처는 같은 문제를 계속 다시 읽고 OCR 글자가 조금씩 달라진다 → 비슷하면 같은 문제로 보고 다시 부르지 않는다 (API 요금 절약)
    const sim = window.QplayCollect && window.QplayCollect.questionSimilarity;
    // OX는 '국내성이다/평양성이다'처럼 한 단어만 다른 다음 문제가 많다 → 15초 안 + 92점 이상일 때만 같은 문제로 본다
    const sameAsLast = !manual && lastAiQuestion && lastAiSheet === selectedSheet && sim
        && Date.now() - lastAiTime < 15000
        // 보기가 있으면 보기가 같고 질문이 75점 이상이면 같은 문제(화면 인식이 흔들려도 다시 묻지 않음),
        // 보기 없는 OX는 한 단어만 다른 다음 문제가 많아서 92점 이상일 때만
        && sim(q.question, lastAiQuestion) >= (Object.keys(q.choices || {}).length ? 75 : 92)
        // "다음 중 …아닌 것은?"처럼 질문은 같고 보기만 다른 문제는 새 문제
        && sameChoices(Object.values(q.choices || {}).join(' '), lastAiChoices, sim);
    if (!manual && (key === lastAiKey || sameAsLast)) {
        // 자동 캡처가 같은 문제를 다시 읽어 결과창을 새로 그렸으면 이전 답을 다시 붙인다
        if (lastAiHtml) renderAiBox(lastAiHtml);
        return;
    }
    // 방금 답이 나온 문제가 조금 다르게 읽힌 것 → 다시 묻지 않는다 (사진으로 답한 뒤 5초 만에 글자로 2번 더 물었음, 2026-11-15 로그)
    if (!manual && q.fromOcr && recentAnswerFor(q.question)) { renderAiBox(lastAiHtml); return; }
    lastAiKey = key;
    lastAiQuestion = q.question;
    lastAiTime = Date.now();
    lastAiSheet = selectedSheet;
    lastAiChoices = Object.values(q.choices || {}).join(' ');
    // 이 브라우저가 전에 확신 있게 답 받은 문제면 AI를 다시 부르지 않는다
    const cached = aiCacheGet(q);
    if (cached) {
        renderAiBox(cached.html);
        markAnswered(q.question);
        if (cached.answer) autoCopyIfKkong(cached.answer, 'AI(저장된 답)');
        console.log('[AI] 전에 받은 답을 다시 씀 (AI 호출 없음):', q.question);
        return;
    }
    const keepShown = recentAnswerFor(q.question);
    if (!keepShown) lastAiHtml = '';
    if (!keepShown) renderAiBox('<div class="result-sheet"><span class="sheet-tag ai-tag">🤖 AI 추정</span></div><div class="result-answer">생각하는 중…</div>', false);
    try {
        const { r, data } = await postAi(q);
        if (key !== lastAiKey) return; // 그 사이 다른 문제로 넘어감
        if (!r.ok || !data.ok) {
            if (data.error === 'bad-password') {
                // 비밀번호가 바뀌었음 → 다시 받기
                aiPass = ''; writeLocal(AI_PASS_KEY, '');
                setAiMode(false);
                showNotification('AI 비밀번호가 바뀌었어요. 다시 켜 주세요.');
                return;
            }
            const msg = data.error === 'rate-limited' ? '잠깐 너무 많이 물어봤어요. 1분 뒤 다시 시도해 주세요.' : 'AI가 답하지 못했어요.';
            renderAiBox(`<div class="result-sheet"><span class="sheet-tag ai-tag">🤖 AI 추정</span></div><div class="result-answer ai-weak">${msg}</div>`);
            return;
        }
        // Jev 확신: 보기 문제는 고른 보기의 확률(70%+), OX는 confidence(80%+)
        // (2026-11-15 족보 300문제 실측: 보기 문제는 확률 70% 기준이 정답률 그대로이고 느린 응답이 2.1초→1.1초)
        const isChoiceQ = selectedSheet !== 'ox,xo' && Object.keys(q.choices || {}).length >= 2;
        const conf = isChoiceQ && typeof data.probability === 'number'
            ? Math.round(data.probability * 100)
            : (typeof data.confidence === 'number' ? Math.round(data.confidence * 100) : null);
        const sureLine = isChoiceQ && typeof data.probability === 'number' ? AI_SURE_CHOICE : AI_SURE;
        const unsure = (data.model === 'jev' && conf !== null && conf < sureLine) || !!q.partial;
        const head = `<div class="result-sheet"><span class="sheet-tag ai-tag" title="족보에 없어 AI가 추정한 답이에요. 틀릴 수 있어요.">🤖 AI 추정</span></div>`
            + `<div class="result-question">${escapeHtml(q.question)}</div>`
            + (q.partial ? '<div class="result-answer ai-weak"><small>⚠️ 보기가 다 안 읽혀서 AI가 보기 없이 직접 답했어요.</small></div>' : '');
        const first = aiAnswerRow(data.model === 'jev' ? `Jev${conf !== null ? ' ' + conf + '%' : ''}` : 'Claude', data, unsure);
        if (!unsure) {
            renderAiBox(head + first);
            markAnswered(q.question);
            if (conf === null || conf >= sureLine) aiCachePut(q, head + first, data.answer);
            noteAiAnswer(q.question, q.choices, data, data.model === 'jev' ? 'Jev' : 'Claude');
            autoCopyIfKkong(data.answer, 'AI');
            return;
        }
        // Jev가 확신하지 못함 → Jev 답을 먼저 흐리게 보여주고 Claude에게 다시 묻는다
        renderAiBox(head + first + '<div class="result-answer ai-weak"><small class="ai-who">Claude</small> 확인하는 중…</div>', false);
        // 화면 인식으로 읽은 문제면 두 번째 의견은 캡처 사진으로 받는다.
        // (2PM을 '204'로 읽었을 때 Jev·Claude가 같은 깨진 글자를 보고 둘 다 '카시오페아'로 찍어 '일치'가 떴음 → 사진은 2PM을 읽고 '핫티스트')
        // 단 사진은 느리고(2~4초) 비싸서(약 0.3원) Jev가 거의 찍은 수준(30% 미만)일 때만. 30~80%는 Claude 글자로.
        // 사진 확인 기준은 예전 그대로 confidence 30% 미만 (위의 conf는 보기 문제에선 확률이라 값의 뜻이 다름)
        const rawConf = typeof data.confidence === 'number' ? Math.round(data.confidence * 100) : null;
        const useVision = q.fromOcr && lastCaptureCanvas && rawConf !== null && rawConf < AI_VISION_BELOW;
        let second = null;
        if (useVision) {
            second = await askVisionSmart(q, jd => {
                if (key !== lastAiKey) return;
                renderAiBox(head + first + aiAnswerRow(visionLabel(jd), jd, true)
                    + '<div class="result-answer ai-weak"><small class="ai-who">📷 Claude</small> 확인하는 중…</div>', false);
            }, true).catch(() => null);
            lastVisionTime = Date.now(); // 같은 화면에 사진을 또 보내지 않게
        }
        if (!second || !second.r.ok || !second.data.ok) second = await postAi(q, { second: 'claude' }).catch(() => null);
        if (key !== lastAiKey) return;
        if (second && second.r.ok && second.data.ok) {
            // 족보 시험(2026-11-14): Jev가 자신 없는 문제에서 둘이 같은 답이면 89% 정답, 갈리면 반반 → 갈리면 둘 다 흐리게
            const agree = second.data.choice && second.data.choice === data.choice;
            const byVision = second.data.model === 'claude-vision' || second.data.model === 'jev-vision';
            markAnswered(q.question);
            if (agree) {
                const label = byVision ? 'Jev·사진 일치' : 'Jev·Claude 일치';
                renderAiBox(head + aiAnswerRow(label, data, false));
                noteAiAnswer(q.question, q.choices, data, label);
                aiCachePut(q, head + aiAnswerRow(label, data, false), data.answer);
                autoCopyIfKkong(data.answer, 'AI');
            } else if (byVision) {
                // 사진을 본 쪽이 화면을 제대로 읽었을 가능성이 높다 → 사진 답을 위에 진하게
                const html = head + (second.data.question ? `<div class="result-answer ai-weak"><small>📷 사진으로 다시 읽은 문제: ${escapeHtml(second.data.question)}</small></div>` : '')
                    + aiAnswerRow(visionLabel(second.data), second.data, false)
                    + aiAnswerRow(`Jev${conf !== null ? ' ' + conf + '%' : ''}`, data, true);
                renderAiBox(html);
                autoCopyIfKkong(second.data.answer, 'AI(사진)');
                noteAiAnswer(q.question, q.choices, second.data, visionLabel(second.data) + ' (Jev와 다름)');
            } else {
                // 갈리면 더 높은 모델(Claude Opus) 답을 위에 둔다. 2026-11-19 실측: 갈린 12문제 중 Opus 6, Jev 3, 둘 다 오답 3 → 둘 다 흐리게
                renderAiBox(head + '<div class="result-answer ai-weak"><small>⚠️ AI 의견이 갈려요. 둘 다 참고만 하세요.</small></div>'
                    + aiAnswerRow('Claude', second.data, true)
                    + aiAnswerRow(`Jev${conf !== null ? ' ' + conf + '%' : ''}`, data, true));
                noteAiAnswer(q.question, q.choices, second.data, 'Claude (Jev와 갈림)', data);
            }
        } else {
            renderAiBox(head + first);
        }
    } catch (e) {
        if (key === lastAiKey) renderAiBox('<div class="result-sheet"><span class="sheet-tag ai-tag">🤖 AI 추정</span></div><div class="result-answer ai-weak">AI 서버에 연결하지 못했어요.</div>');
    }
}

// ===== 화면 인식 비교용 캡처 모으기 (켠 브라우저에서만) =====
// 주소 끝에 ?samples=1 → 이 브라우저에서 켬, ?samples=0 → 끔. AI 비밀번호가 있어야 서버가 받는다.
// 문제 화면 캡처(원본)와 지금 인식기가 읽은 글자를 보내고, 이어지는 정답 화면의 정답을 붙인다.
// 인식기(Tesseract·PaddleOCR·사진 AI)를 같은 화면으로 비교하려는 것이라 사이트 동작은 바꾸지 않는다.
const SAMPLE_MAX = 300;
const SAMPLE_MODE = (() => {
    try {
        const v = new URLSearchParams(location.search).get('samples');
        if (v === '1') localStorage.setItem('qplay:samples', '1');
        if (v === '0') localStorage.removeItem('qplay:samples');
        return localStorage.getItem('qplay:samples') === '1';
    } catch (e) { return false; }
})();
let sampleCount = (() => { try { return parseInt(localStorage.getItem('qplay:samples:n') || '0', 10) || 0; } catch (e) { return 0; } })();
let lastSample = null; // { id, raw, at }
function sampleBadge() {
    if (!SAMPLE_MODE) return;
    let b = document.getElementById('sampleBadge');
    if (!b) {
        b = document.createElement('div');
        b.id = 'sampleBadge';
        b.style.cssText = 'position:fixed;right:max(12px, env(safe-area-inset-right, 0px));bottom:calc(12px + env(safe-area-inset-bottom, 0px));z-index:50;background:#1d2320;color:#fff;font-size:12px;padding:6px 10px;border-radius:8px;opacity:.85;pointer-events:none';
        document.body.appendChild(b);
    }
    b.textContent = sampleCount >= SAMPLE_MAX ? `📸 캡처 수집 끝 (${SAMPLE_MAX}장)` : `📸 캡처 수집 중 ${sampleCount}장`;
}
if (SAMPLE_MODE) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', sampleBadge); else sampleBadge(); }

function maybeSaveSample(aiQ) {
    if (!SAMPLE_MODE || !aiPass || !lastCaptureCanvas || sampleCount >= SAMPLE_MAX) return;
    const raw = String(lastRawOcrText || '');
    if (!aiQ && !looksLikeQuestionScreen(raw)) return; // 문제 화면으로 보이는 것만
    const now = Date.now();
    const sim = window.QplayCollect && window.QplayCollect.questionSimilarity;
    if (lastSample && now - lastSample.at < 15000 && (!sim || sim(raw.slice(0, 200), lastSample.raw.slice(0, 200)) >= 60)) return; // 같은 화면은 한 번만
    let image;
    try { image = lastCaptureCanvas.toDataURL('image/jpeg', 0.85); } catch (e) { return; }
    if (image.length > 880 * 1024) return;
    const id = `${now}-${Math.random().toString(16).slice(2, 8)}`;
    lastSample = { id, raw, at: now };
    sampleCount++;
    try { localStorage.setItem('qplay:samples:n', String(sampleCount)); } catch (e) { /* 무시 */ }
    sampleBadge();
    fetch(AI_ENDPOINT, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sample: true, pass: aiPass, id, sheet: selectedSheet, raw: raw.slice(0, 2000),
            ocr: aiQ ? { question: aiQ.question || '', choices: aiQ.choices || {}, vision: !!aiQ.vision } : null, image })
    }).catch(() => { /* 실패는 무시 */ });
}
window.addEventListener('qplay:answer', e => {
    const s = lastSample;
    const t = e.detail || {};
    if (!SAMPLE_MODE || !aiPass || !s || Date.now() - s.at > 90000) return;
    lastSample = null;
    fetch(AI_ENDPOINT, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sampleTruth: true, pass: aiPass, id: s.id, sheet: t.sheet, question: t.question || '', choices: t.choices || {}, truth: t.answer, number: t.number })
    }).catch(() => { /* 실패는 무시 */ });
});

// ===== 정답 화면으로 AI 답 채점 =====
// 문제 화면 뒤에 바로 정답 화면이 나오므로, 방금 띄운 AI 답이 맞았는지 화면에 표시하고 서버에 기록한다.
// 기록이 쌓이면 어느 경로(Jev, Claude 글자, Claude 사진)가 실제로 얼마나 틀리는지 숫자로 볼 수 있다.
let lastShownAi = null;
function noteAiAnswer(question, choices, data, label, other) {
    if (!data) return;
    const opts = Array.isArray(choices) ? Object.fromEntries(choices.map((c, i) => [String(i + 1), c])) : (choices || {});
    lastShownAi = {
        sheet: selectedSheet, question: String(question || ''), choices: opts,
        choice: data.choice ? String(data.choice) : null, answer: String(data.answer || ''),
        model: data.model || '', label, confidence: typeof data.confidence === 'number' ? data.confidence : null,
        probability: typeof data.probability === 'number' ? data.probability : null,
        other: other ? { model: other.model || '', choice: other.choice ? String(other.choice) : null, answer: String(other.answer || '') } : null,
        at: Date.now()
    };
}
function sameAnswerText(a, b) {
    const c = s => String(s || '').replace(/^\d+\.\s*/, '').replace(/\s*-[^-]{1,12}-\s*$/, '').replace(/[^0-9A-Za-z가-힣]/g, '').toLowerCase();
    const x = c(a), y = c(b);
    return !!x && !!y && (x === y || (Math.min(x.length, y.length) >= 2 && (x.includes(y) || y.includes(x))));
}
window.addEventListener('qplay:answer', e => {
    const ai = lastShownAi;
    const t = e.detail || {};
    if (!ai || ai.sheet !== t.sheet || Date.now() - ai.at > 90000) return;
    const sim = window.QplayCollect && window.QplayCollect.questionSimilarity;
    if (sim && ai.question && t.question && sim(ai.question, t.question) < 55) return; // 다른 문제의 정답 화면
    lastShownAi = null; // 한 번만 채점
    const isOx = t.sheet === 'ox,xo';
    let correct;
    if (isOx) correct = String(ai.choice || ai.answer).toUpperCase().slice(0, 1) === String(t.answer).toUpperCase().replace(/^0$/, 'O').slice(0, 1);
    else if (t.number && ai.choice) correct = String(t.number) === ai.choice || sameAnswerText(ai.answer, t.answer);
    else correct = sameAnswerText(ai.answer, t.answer);
    const box = document.getElementById('aiAnswer');
    if (box) {
        box.insertAdjacentHTML('beforeend', correct
            ? '<div class="result-answer"><small>✅ 정답 화면 확인: AI 맞음</small></div>'
            : `<div class="result-answer"><small>❌ 정답 화면 확인: AI 틀림 → 정답 <b>${escapeHtml(t.answer)}</b></small></div>`);
    }
    console.log('[채점]', correct ? '맞음' : '틀림', ai.label, ai.answer, '→ 정답', t.answer);
    if (!aiPass) return;
    fetch(AI_ENDPOINT, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ grade: true, pass: aiPass, sheet: t.sheet, question: t.question || ai.question, choices: t.choices || ai.choices,
            truth: t.answer, truthNumber: t.number, correct, ai })
    }).catch(() => { /* 기록 실패는 무시 */ });
});

function askAiFromSearchBox() {
    const q = searchInput ? searchInput.value.trim() : '';
    if (q) askAi({ question: q, choices: {} }, true);
}
window.askAiFromSearchBox = askAiFromSearchBox;

/**
 * 원본 OCR 글자를 수집기에 넘긴다.
 * 문제가 가려져 보기로 답을 찾았으면 결과를 표시하고 true(일반 검색 생략)를 반환.
 */
function handleRawOcrText(rawText, isAutoMode, captureRect) {
    const qc = window.QplayCollect;
    if (rawText) lastRawOcrText = rawText;
    if (!qc || !rawText) return false;

    let result;
    try {
        result = qc.observe(rawText, selectedSheet, questionsData);
    } catch (e) {
        console.warn('수집기 오류:', e);
        return false;
    }

    if (result.saved) {
        if (result.saved.sheet === selectedSheet) {
            questionsData.push({
                question: result.saved.question,
                answer: result.saved.answer,
                index: -1,
                sheet: result.saved.sheet,
                collected: true
            });
        }
        updateCollectedBadge();
        showNotification(`📥 족보에 없던 문제를 모았어요: ${result.saved.answer}`);
    }

    const fb = result.fallback;
    if (!fb || !fb.items.length) return false;

    if (fb.key !== lastOCRText) {
        lastOCRText = fb.key;
        if (!isAutoMode) {
            savedSelectionRect = captureRect;
            startAutoCapture();
        }
        presetSearchResults = fb.items;
        currentSearchTerm = fb.choices.join(' ');
        if (searchInput) searchInput.value = currentSearchTerm;
        if (clearSearchBtn) clearSearchBtn.classList.add('show');
        window.currentQuestionKeywords = [];
        window.currentChoiceKeywords = [];
        displayedCount = 0;
        performSearch(true);
        showNotification('문제가 가려져 있어 보기로 답을 찾았어요');
    }
    return true;
}

function updateCollectedBadge() {
    const btn = document.getElementById('collectedBtn');
    if (!btn || !window.QplayCollect) return;
    const count = window.QplayCollect.totalCount();
    btn.textContent = `📥 모은 문제 ${count}`;
    btn.style.display = '';
}

// 모은 문제를 TSV 파일로 내려받기 (족보에 합칠 때 사용)
function downloadCollected() {
    if (!window.QplayCollect) return;
    const blob = new Blob(['﻿' + window.QplayCollect.toTsv()], { type: 'text/tab-separated-values;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const d = new Date();
    a.href = url;
    a.download = `모은문제_${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.tsv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
let savedSelectionRect = null;

// 모든 이벤트 리스너 초기화 함수
function initEventListeners() {
    // 모은 문제 버튼
    const collectedBtn = document.getElementById('collectedBtn');
    if (collectedBtn) {
        // 모은 문제 현황 페이지 (새 탭: 자동족보 화면 공유가 끊기지 않게)
        collectedBtn.addEventListener('click', () => window.open('collected.html', '_blank'));
        updateCollectedBadge();
    }

    // 문제 제보 및 도움말 모달 관련 요소
    const reportBtn = document.getElementById('reportBtn');
    const reportModal = document.getElementById('reportModal');
    const reportModalOverlay = document.getElementById('reportModalOverlay');
    const reportModalClose = document.getElementById('reportModalClose');
    const reportBtnCancel = document.getElementById('reportBtnCancel');
    const reportBtnSubmit = document.getElementById('reportBtnSubmit');
    const reportForm = document.getElementById('reportForm');
    const reportSuccessMessage = document.getElementById('reportSuccessMessage');

    const helpBtn = document.getElementById('helpBtn');
    const helpModal = document.getElementById('helpModal');
    const helpModalOverlay = document.getElementById('helpModalOverlay');
    const helpModalClose = document.getElementById('helpModalClose');

    // 디스코드 웹훅 URL (사용자 제공)
    const DISCORD_WEBHOOK_URL = 'https://discordapp.com/api/webhooks/1456287573365227582/tcHV62OGRYho5kNYZ1TLMdR4RwxM3He0TtnVOGH0k-cO-bKfUylnrZonGeOpKOi67zBW';

    // 문제 제보 모달 열기
    if (reportBtn && reportModal && reportModalOverlay) {
        reportBtn.addEventListener('click', () => {
            reportModal.classList.add('show');
            reportModalOverlay.classList.add('show');
        });
    }

    // 문제 제보 모달 닫기 함수
    const closeReportModal = () => {
        if (reportModal && reportModalOverlay) {
            reportModal.classList.remove('show');
            reportModalOverlay.classList.remove('show');
            // 폼 초기화는 나중에 성공 시에만 하거나, 필요하면 여기서 수행
        }
    };

    if (reportModalClose) reportModalClose.addEventListener('click', closeReportModal);
    if (reportBtnCancel) reportBtnCancel.addEventListener('click', closeReportModal);
    if (reportModalOverlay) reportModalOverlay.addEventListener('click', closeReportModal);

    // 스크린샷 첨부 관련 로직
    const imageDropZone = document.getElementById('imageDropZone');
    const imageInput = document.getElementById('imageInput');
    const imagePreview = document.getElementById('imagePreview');
    let attachedFile = null;

    if (imageDropZone && imageInput) {
        // 클릭하여 파일 선택
        imageDropZone.addEventListener('click', () => imageInput.click());

        // 파일 선택 시 처리
        imageInput.addEventListener('change', (e) => {
            if (e.target.files && e.target.files[0]) {
                handleFileSelect(e.target.files[0]);
            }
        });

        // 드래그 앤 드롭 이벤트
        imageDropZone.addEventListener('dragover', (e) => {
            e.preventDefault();
            imageDropZone.style.borderColor = '#667eea';
            imageDropZone.style.backgroundColor = '#f0f4ff';
        });

        imageDropZone.addEventListener('dragleave', (e) => {
            e.preventDefault();
            imageDropZone.style.borderColor = '#ddd';
            imageDropZone.style.backgroundColor = '';
        });

        imageDropZone.addEventListener('drop', (e) => {
            e.preventDefault();
            imageDropZone.style.borderColor = '#ddd';
            imageDropZone.style.backgroundColor = '';

            if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                handleFileSelect(e.dataTransfer.files[0]);
            }
        });

        // 붙여넣기 이벤트 (window 전체에서 감지하거나 모달 내에서 감지)
        document.addEventListener('paste', (e) => {
            if (!reportModal.classList.contains('show')) return;

            if (e.clipboardData && e.clipboardData.items) {
                for (let i = 0; i < e.clipboardData.items.length; i++) {
                    const item = e.clipboardData.items[i];
                    if (item.type.indexOf('image') !== -1) {
                        const file = item.getAsFile();
                        handleFileSelect(file);
                        break;
                    }
                }
            }
        });
    }

    // 파일 선택 처리 함수
    function handleFileSelect(file) {
        if (!file.type.match('image.*')) {
            alert('이미지 파일만 첨부할 수 있습니다.');
            return;
        }

        attachedFile = file;

        // 미리보기 표시
        const reader = new FileReader();
        reader.onload = (e) => {
            imagePreview.innerHTML = `
                <div style="position: relative; display: inline-block;">
                    <img src="${e.target.result}" style="max-width: 100%; max-height: 200px; border-radius: 8px; border: 1px solid #ddd;">
                    <button type="button" id="removeImageBtn" style="position: absolute; top: -10px; right: -10px; background: #ff4444; color: white; border: none; border-radius: 50%; width: 24px; height: 24px; cursor: pointer; display: flex; align-items: center; justify-content: center;">×</button>
                </div>
            `;

            // 이미지 삭제 버튼 이벤트
            document.getElementById('removeImageBtn').addEventListener('click', (e) => {
                e.stopPropagation(); // 부모 클릭 방지
                attachedFile = null;
                imageInput.value = ''; // input 초기화
                imagePreview.innerHTML = '';
            });
        };
        reader.readAsDataURL(file);
    }

    // 문제 제보 제출
    if (reportForm) {
        reportForm.addEventListener('submit', async (e) => {
            e.preventDefault();

            const categorySelect = document.getElementById('reportCategory');
            const descriptionInput = document.getElementById('reportDescription');
            const submitBtn = document.getElementById('reportBtnSubmit');

            // 유효성 검사
            if (!categorySelect.value || !descriptionInput.value.trim()) {
                alert('카테고리와 문제 설명을 입력해주세요.');
                return;
            }

            // 로딩 상태 표시
            const originalBtnText = submitBtn.textContent;
            submitBtn.textContent = '제보 중...';
            submitBtn.disabled = true;

            try {
                const formData = new FormData();

                // 디스코드 웹훅 메시지 페이로드 구성
                const payload = {
                    username: 'Qplay 문제 제보',
                    content: `🚨 **새로운 문제 제보가 도착했습니다!**\n\n**카테고리:** ${categorySelect.value}\n**내용:** ${descriptionInput.value}\n**일시:** ${new Date().toLocaleString()}`
                };

                // FormData에 메시지 내용 추가 (payload_json 필드 사용)
                formData.append('payload_json', JSON.stringify(payload));

                // 파일이 있으면 추가 (파일명을 명시적으로 설정)
                if (attachedFile) {
                    // 파일명이 없는 경우 기본 파일명 설정
                    const fileName = attachedFile.name || `screenshot_${Date.now()}.png`;
                    formData.append('file', attachedFile, fileName);
                }

                // 디스코드 웹훅으로 전송
                const response = await fetch(DISCORD_WEBHOOK_URL, {
                    method: 'POST',
                    body: formData
                });

                if (response.ok) {
                    // 성공 메시지 표시
                    if (reportSuccessMessage) {
                        reportSuccessMessage.classList.add('show');
                        reportSuccessMessage.style.display = 'block';

                        // 폼 초기화
                        reportForm.reset();
                        attachedFile = null;
                        imagePreview.innerHTML = '';

                        // 2초 후 닫기
                        setTimeout(() => {
                            reportSuccessMessage.style.display = 'none';
                            reportSuccessMessage.classList.remove('show');
                            closeReportModal();
                        }, 2000);
                    }
                } else {
                    throw new Error('전송 실패');
                }
            } catch (error) {
                console.error('제보 전송 실패:', error);
                alert('제보 전송에 실패했습니다. 잠시 후 다시 시도해주세요.');
            } finally {
                // 버튼 상태 복구
                submitBtn.textContent = originalBtnText;
                submitBtn.disabled = false;
            }
        });
    }

    // 도움말 모달 열기
    if (helpBtn && helpModal && helpModalOverlay) {
        helpBtn.addEventListener('click', () => {
            helpModal.classList.add('show');
            helpModalOverlay.classList.add('show');
        });
    }

    // 도움말 모달 닫기 함수
    const closeHelpModal = () => {
        if (helpModal && helpModalOverlay) {
            helpModal.classList.remove('show');
            helpModalOverlay.classList.remove('show');
        }
    };

    if (helpModalClose) helpModalClose.addEventListener('click', closeHelpModal);
    if (helpModalOverlay) helpModalOverlay.addEventListener('click', closeHelpModal);
    // 체크박스 이벤트 리스너
    const autoCopyCheckbox = document.getElementById('autoCopyCheckbox');
    if (autoCopyCheckbox) {
        autoCopyCheckbox.addEventListener('change', function (e) {
            autoCopyEnabled = e.target.checked;
        });
    }

    // 자동지우기 체크박스 이벤트 리스너
    const autoClearCheckbox = document.getElementById('autoClearCheckbox');
    if (autoClearCheckbox) {
        autoClearCheckbox.addEventListener('change', function (e) {
            autoClearEnabled = e.target.checked;
        });
    }

    const autoJokboCheckbox = document.getElementById('autoJokboCheckbox');
    if (autoJokboCheckbox) {
        autoJokboCheckbox.addEventListener('change', function (e) {
            autoJokboEnabled = e.target.checked;
            // 모드 변경 시 검색 재실행
            displayedCount = 0;
            performSearch(true);
        });
    }

    // 카메라 관련 요소 초기화
    cameraModal = document.getElementById('cameraModal');
    cameraVideo = document.getElementById('cameraVideo');
    cameraBtn = document.getElementById('cameraBtn');
    cameraCaptureBtn = document.getElementById('cameraCaptureBtn');
    cameraCloseBtn = document.getElementById('cameraCloseBtn');
    cameraContinueCheckbox = document.getElementById('cameraContinueCheckbox');
    cameraLoading = document.getElementById('cameraLoading');
    cameraMinimizeBtn = document.getElementById('cameraMinimizeBtn');
    cameraMaximizeBtn = document.getElementById('cameraMaximizeBtn');
    cameraCloseBtnHeader = document.getElementById('cameraCloseBtnHeader');

    // 카메라 버튼 클릭 이벤트
    if (cameraBtn) {
        cameraBtn.addEventListener('click', function () {
            openCamera();
        });
    }

    // 카메라 닫기 버튼 클릭 이벤트
    if (cameraCloseBtn) {
        cameraCloseBtn.addEventListener('click', function () {
            closeCamera();
        });
    }

    // 최소화 버튼 클릭 이벤트
    if (cameraMinimizeBtn) {
        cameraMinimizeBtn.addEventListener('click', function () {
            toggleMinimize();
        });
    }

    // 최대화 버튼 클릭 이벤트
    if (cameraMaximizeBtn) {
        cameraMaximizeBtn.addEventListener('click', function () {
            toggleMinimize();
        });
    }

    // 헤더 닫기 버튼 클릭 이벤트
    if (cameraCloseBtnHeader) {
        cameraCloseBtnHeader.addEventListener('click', function () {
            closeCamera();
        });
    }

    // 카메라 중단없이 체크박스는 이벤트 리스너 불필요 (상태만 확인)

    // 캡처 버튼 클릭 이벤트
    if (cameraCaptureBtn) {
        cameraCaptureBtn.addEventListener('click', function () {
            if (isAutoCaptureMode) {
                // 자동 모드 중이면 중지
                stopAutoCapture();
            } else {
                // 수동 캡처 시작
                captureAndOCR(false);
            }
        });
    }

    // result-item 클릭 이벤트 리스너 (이벤트 위임)
    const resultsDiv = document.getElementById('results');
    if (resultsDiv) {
        resultsDiv.addEventListener('click', function (e) {
            // 🚩 오답 신고 버튼 → 신고 전송 (카드 복사 동작으로 번지지 않게 먼저 처리)
            const flagBtn = e.target.closest('.flag-btn');
            if (flagBtn) {
                e.stopPropagation();
                submitWrongAnswerReport(flagBtn);
                return;
            }
            // 🤖 AI 답 줄 → 누르면 그 답 복사 (자동복사 설정과 상관없이)
            const aiRow = e.target.closest('.ai-copyable');
            if (aiRow) {
                const text = aiRow.getAttribute('data-copy') || '';
                if (text) {
                    pendingCopyText = '';
                    navigator.clipboard.writeText(text)
                        .then(() => {
                            showNotification('📋 복사했어요: ' + text);
                            aiRow.classList.add('ai-copied');
                            setTimeout(() => aiRow.classList.remove('ai-copied'), 600);
                            document.querySelectorAll('.ai-copy-pending').forEach(el => el.remove());
                        })
                        .catch(() => copyToClipboard(text));
                }
                return;
            }
            const resultItem = e.target.closest('.result-item');
            if (resultItem && autoCopyEnabled) {
                const answer = resultItem.getAttribute('data-answer');
                if (answer) {
                    // HTML 엔티티 디코딩
                    const tempDiv = document.createElement('div');
                    tempDiv.innerHTML = answer;
                    const decodedAnswer = tempDiv.textContent || tempDiv.innerText || '';
                    copyToClipboard(decodedAnswer);
                }
            }
        });
    }

    // 출력 개수 드롭다운 이벤트 리스너
    const resultLimitSelect = document.getElementById('resultLimitSelect');
    if (resultLimitSelect) {
        resultLimitSelect.addEventListener('change', function (e) {
            maxResults = parseInt(e.target.value, 10);
            displayedCount = 0; // 리셋
            performSearch();
        });
    }

    // 카메라 모달 드래그 기능 초기화
    initDragFunctionality();
}

// 카메라 모달 드래그 기능 초기화
function initDragFunctionality() {
    const header = document.querySelector('.camera-modal-header');
    if (!header || !cameraModal) return;

    header.addEventListener('mousedown', (e) => {
        // 버튼 클릭은 드래그로 처리하지 않음
        if (e.target.closest('button')) return;

        // 최소화 상태에서는 드래그 비활성화
        if (cameraModal.classList.contains('minimized')) return;

        isDragging = true;
        const rect = cameraModal.getBoundingClientRect();
        dragStartX = e.clientX;
        dragStartY = e.clientY;
        modalStartLeft = rect.left;
        modalStartTop = rect.top;

        cameraModal.classList.add('dragging');
        e.preventDefault();
        e.stopPropagation(); // 다른 이벤트와 충돌 방지
    });

    document.addEventListener('mousemove', (e) => {
        if (!isDragging) return;

        const deltaX = e.clientX - dragStartX;
        const deltaY = e.clientY - dragStartY;

        const newLeft = modalStartLeft + deltaX;
        const newTop = modalStartTop + deltaY;

        // 화면 경계 체크
        const maxLeft = window.innerWidth - cameraModal.offsetWidth;
        const maxTop = window.innerHeight - cameraModal.offsetHeight;

        const clampedLeft = Math.max(0, Math.min(newLeft, maxLeft));
        const clampedTop = Math.max(0, Math.min(newTop, maxTop));

        cameraModal.style.left = clampedLeft + 'px';
        cameraModal.style.top = clampedTop + 'px';
        cameraModal.style.right = 'auto';
        cameraModal.style.bottom = 'auto';
    });

    document.addEventListener('mouseup', (e) => {
        if (isDragging) {
            isDragging = false;
            cameraModal.classList.remove('dragging');
        }
    });
}

// 영역 선택 초기화 함수
function initSelectionArea() {
    selectionBox = document.getElementById('selectionBox');
    const videoContainer = document.querySelector('.camera-video-container');

    if (!videoContainer || !selectionBox) return;

    // 마우스 다운 - 선택 시작
    videoContainer.addEventListener('mousedown', (e) => {
        if (!cameraStream) return;
        isSelecting = true;
        const rect = videoContainer.getBoundingClientRect();
        selectionStart.x = e.clientX - rect.left;
        selectionStart.y = e.clientY - rect.top;
        selectionBox.style.display = 'block';
        selectionBox.classList.add('active');
    });

    // 마우스 이동 - 선택 영역 업데이트
    videoContainer.addEventListener('mousemove', (e) => {
        if (!isSelecting || !cameraStream) return;
        const rect = videoContainer.getBoundingClientRect();
        selectionEnd.x = e.clientX - rect.left;
        selectionEnd.y = e.clientY - rect.top;

        updateSelectionBox();
    });

    // 마우스 업 - 선택 종료
    document.addEventListener('mouseup', () => {
        if (isSelecting) {
            isSelecting = false;
        }
    });
}

// 선택 박스 업데이트
function updateSelectionBox() {
    if (!selectionBox) return;

    const left = Math.min(selectionStart.x, selectionEnd.x);
    const top = Math.min(selectionStart.y, selectionEnd.y);
    const width = Math.abs(selectionEnd.x - selectionStart.x);
    const height = Math.abs(selectionEnd.y - selectionStart.y);

    selectionBox.style.left = left + 'px';
    selectionBox.style.top = top + 'px';
    selectionBox.style.width = width + 'px';
    selectionBox.style.height = height + 'px';
}

// 선택 영역 좌표를 비디오 좌표로 변환
function getSelectionRect() {
    if (!cameraVideo || !selectionBox) return null;

    // 최소화 상태 확인
    const isMinimized = cameraModal && cameraModal.classList.contains('minimized');
    if (isMinimized) {
        return null; // 최소화 상태에서는 null 반환하여 savedSelectionRect 사용
    }

    const videoRect = cameraVideo.getBoundingClientRect();
    const containerRect = selectionBox.parentElement.getBoundingClientRect();

    // display: none인 경우 width/height가 0이 될 수 있음
    if (videoRect.width === 0 || videoRect.height === 0) {
        return null;
    }

    const scaleX = cameraVideo.videoWidth / videoRect.width;
    const scaleY = cameraVideo.videoHeight / videoRect.height;

    // scale이 유효하지 않은 경우 (NaN, Infinity 등)
    if (!isFinite(scaleX) || !isFinite(scaleY)) {
        return null;
    }

    const left = Math.min(selectionStart.x, selectionEnd.x);
    const top = Math.min(selectionStart.y, selectionEnd.y);
    const width = Math.abs(selectionEnd.x - selectionStart.x);
    const height = Math.abs(selectionEnd.y - selectionStart.y);

    // 영역이 너무 작으면 전체 화면 사용
    if (width < 10 || height < 10) {
        return null;
    }

    return {
        x: left * scaleX,
        y: top * scaleY,
        width: width * scaleX,
        height: height * scaleY
    };
}

// 카메라 열기 함수
async function openCamera() {
    try {
        // 화면 공유 권한 확인
        if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
            throw new Error('이 브라우저는 화면 공유 기능을 지원하지 않습니다.');
        }

        // 화면 공유 요청 (스크린 캡처)
        cameraStream = await navigator.mediaDevices.getDisplayMedia({
            video: {
                displaySurface: 'browser' // 브라우저 화면 캡처
            },
            audio: false
        });
        cameraVideo.srcObject = cameraStream;
        cameraModal.classList.add('show');
        cameraCaptureBtn.disabled = false;

        // 영역 선택 초기화
        setTimeout(() => {
            initSelectionArea();
        }, 100);

        // 스트림이 종료되면 모달 닫기
        cameraStream.getVideoTracks()[0].addEventListener('ended', () => {
            closeCamera();
        });
    } catch (error) {
        console.error('화면 공유 실패:', error);
        let errorMessage = '화면 공유에 접근할 수 없습니다.';

        if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') {
            errorMessage = '화면 공유 권한이 거부되었습니다. 브라우저 설정에서 화면 공유 권한을 허용해주세요.';
        } else if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') {
            errorMessage = '화면을 찾을 수 없습니다.';
        } else if (error.name === 'NotReadableError' || error.name === 'TrackStartError') {
            errorMessage = '화면이 다른 애플리케이션에서 사용 중입니다.';
        }

        alert(errorMessage);
    }
}

// 카메라 최소화/최대화 토글 함수
function toggleMinimize() {
    if (!cameraModal) return;

    const isMinimized = cameraModal.classList.contains('minimized');
    if (isMinimized) {
        cameraModal.classList.remove('minimized');
    } else {
        cameraModal.classList.add('minimized');
    }
}

// 카메라 닫기 함수
function closeCamera() {
    // 자동 캡처 중지
    stopAutoCapture();

    if (cameraStream) {
        cameraStream.getTracks().forEach(track => track.stop());
        cameraStream = null;
    }
    cameraVideo.srcObject = null;
    cameraModal.classList.remove('show');
    cameraModal.classList.remove('minimized');
    cameraLoading.style.display = 'none';
    cameraCaptureBtn.disabled = false;
    cameraCaptureBtn.textContent = '캡처';

    // 중단없이 체크박스 리셋
    if (cameraContinueCheckbox) {
        cameraContinueCheckbox.checked = false;
    }

    // 선택 영역 리셋
    if (selectionBox) {
        selectionBox.style.display = 'none';
        selectionBox.classList.remove('active');
    }
    isSelecting = false;
    lastOCRText = '';
    savedSelectionRect = null;

    // 드래그 위치 리셋
    isDragging = false;
    cameraModal.classList.remove('dragging');
    cameraModal.style.left = '';
    cameraModal.style.top = '';
    cameraModal.style.right = '20px';
    cameraModal.style.bottom = '20px';
}


// 자동 캡처 시작
function startAutoCapture() {
    if (isAutoCaptureMode) return;

    isAutoCaptureMode = true;
    cameraCaptureBtn.textContent = '자동 캡처 중...';
    cameraCaptureBtn.disabled = true;

    // 2초마다 자동 캡처
    autoCaptureInterval = setInterval(() => {
        if (cameraStream && isAutoCaptureMode) {
            captureAndOCR(true);
        }
    }, 2000); // 2초 간격
}

// 자동 캡처 중지
function stopAutoCapture() {
    if (!isAutoCaptureMode) return;

    isAutoCaptureMode = false;
    if (autoCaptureInterval) {
        clearInterval(autoCaptureInterval);
        autoCaptureInterval = null;
    }
    cameraCaptureBtn.textContent = '캡처';
    cameraCaptureBtn.disabled = false;
}

// 이미지 캡처 및 OCR 처리 함수 (Feature Flag로 선택)
async function captureAndOCR(isAutoMode = false) {
    // Feature Flag 확인
    const useWorker = window.QPLAY_FEATURES?.enableOcrPool && window.ocrWorker;

    if (useWorker) {
        try {
            return await captureAndOCRWithWorker(isAutoMode);
        } catch (error) {
            console.warn('Worker OCR 실패, 기존 방식으로 fallback:', error);
            return await captureAndOCRLegacy(isAutoMode);
        }
    }

    return await captureAndOCRLegacy(isAutoMode);
}

// Workers를 사용한 OCR
async function captureAndOCRWithWorker(isAutoMode = false) {
    if (!cameraStream || !window.ocrWorker) {
        return await captureAndOCRLegacy(isAutoMode);
    }

    const requestId = `ocr-${Date.now()}-${Math.random()}`;
    const startTime = performance.now();

    try {
        if (!isAutoMode) {
            cameraCaptureBtn.disabled = true;
        }

        const selectionRect = getSelectionRect();
        const captureRect = isAutoMode && !selectionRect ? savedSelectionRect : selectionRect;

        if (!captureRect && !isAutoMode) {
            alert('영역을 선택해주세요.');
            cameraLoading.style.display = 'none';
            cameraCaptureBtn.disabled = false;
            return;
        }

        const canvas = document.createElement('canvas');

        if (captureRect) {
            canvas.width = captureRect.width;
            canvas.height = captureRect.height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(
                cameraVideo,
                captureRect.x, captureRect.y, captureRect.width, captureRect.height,
                0, 0, captureRect.width, captureRect.height
            );
        } else {
            canvas.width = cameraVideo.videoWidth;
            canvas.height = cameraVideo.videoHeight;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(cameraVideo, 0, 0, canvas.width, canvas.height);
        }

        rememberCapture(canvas); // AI 사진 질문용 원본 (전처리 전)

        // 이미지 전처리 적용 (OCR 성능 향상)
        preprocessImageForOCR(canvas);

        const imageBitmap = await createImageBitmap(canvas);

        return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                reject(new Error('OCR 타임아웃'));
            }, 30000);

            const handler = (event) => {
                if (event.data.id !== requestId) {
                    return;
                }

                clearTimeout(timeout);
                window.ocrWorker.removeEventListener('message', handler);

                if (event.data.type === 'ocr-error') {
                    reject(new Error(event.data.error));
                    return;
                }

                if (event.data.type === 'ocr-result') {
                    const ocrMs = performance.now() - startTime;
                    if (window.logTelemetry) {
                        window.logTelemetry({
                            event: 'ocr-complete',
                            ocr_ms: ocrMs,
                            confidence: event.data.confidence
                        });
                    }

                    // 보기 역추적 / 문제 수집 (원본 OCR 글자 기준). 처리됐으면 일반 검색 생략
                    if (handleRawOcrText(event.data.text, isAutoMode, captureRect)) {
                        cameraLoading.style.display = 'none';
                        if (!isAutoMode) cameraCaptureBtn.disabled = false;
                        resolve();
                        return;
                    }

                    let cleanedText = event.data.text.trim().replace(/\s+/g, ' ').replace(/\n/g, ' ');

                    // OCR 후처리: 한자 → 한글 읽기 치환 (특수문자 제거로 한자가 공백으로 지워지기 전에 먼저)
                    cleanedText = postProcessOCRText(cleanedText);

                    // 특수문자 제거 (한글, 영문, 숫자, 기본 구두점만 유지)
                    cleanedText = cleanedText.replace(/[^가-힣a-zA-Z0-9\s?.,!;:()[\]{}』」]/g, ' ');
                    cleanedText = cleanedText.replace(/\s+/g, ' ').trim();

                    // 음독 문제 감지
                    const isPronunciationQuestion = cleanedText.includes('음독') ||
                        cleanedText.includes('읽기') ||
                        cleanedText.includes('독음') ||
                        cleanedText.includes('읽으');
                    // 선택지 추출을 위해 항상 originalText 전달
                    const originalText = cleanedText;

                    // 문제만 추출 (OCR 결과에서 문제 부분만 추출, 원본 텍스트 전달)
                    cleanedText = extractQuestion(cleanedText, originalText);

                    if (isAutoMode) {
                        if (cleanedText && cleanedText.length > 0 && cleanedText !== lastOCRText) {
                            lastOCRText = cleanedText;
                            processOCRResult(cleanedText, true);
                        }
                    } else {
                        if (cleanedText && cleanedText.length > 0) {
                            lastOCRText = cleanedText;
                            savedSelectionRect = captureRect;
                            processOCRResult(cleanedText, false);
                            startAutoCapture();
                        }
                    }

                    cameraLoading.style.display = 'none';
                    if (!isAutoMode) {
                        cameraCaptureBtn.disabled = false;
                    }

                    resolve();
                }
            };

            window.ocrWorker.addEventListener('message', handler);
            window.ocrWorker.postMessage({
                type: 'ocr',
                id: requestId,
                payload: imageBitmap,
                config: {
                    lang: 'eng+kor',
                    tesseditPagesegMode: 6
                }
            }, [imageBitmap]);
        });
    } catch (error) {
        console.error('Worker OCR 처리 실패:', error);
        return await captureAndOCRLegacy(isAutoMode);
    }
}

// 이미지 전처리 함수 (OCR 성능 향상)
function preprocessImageForOCR(canvas) {
    const ctx = canvas.getContext('2d');
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imageData.data;

    // 1. 그레이스케일 변환 + 대비 증가
    const contrastFactor = 1.3; // 대비 증가 계수 (1.0 = 원본)

    for (let i = 0; i < data.length; i += 4) {
        // 그레이스케일 변환 (RGB를 밝기값으로)
        const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];

        // 대비 증가 적용
        let adjusted = ((gray - 128) * contrastFactor) + 128;
        adjusted = Math.max(0, Math.min(255, adjusted)); // 0-255 범위로 제한

        // RGB 모두 같은 값으로 설정 (그레이스케일)
        data[i] = adjusted;     // R
        data[i + 1] = adjusted; // G
        data[i + 2] = adjusted; // B
        // data[i + 3]은 알파값이므로 그대로 유지
    }

    ctx.putImageData(imageData, 0, 0);

    // 2. 크기 조정 (너무 크면 느리고, 너무 작으면 정확도 하락)
    const maxWidth = 1600; // 최대 너비
    if (canvas.width > maxWidth) {
        const scale = maxWidth / canvas.width;
        const newWidth = maxWidth;
        const newHeight = canvas.height * scale;

        // 임시 캔버스에 리사이징
        const tempCanvas = document.createElement('canvas');
        tempCanvas.width = newWidth;
        tempCanvas.height = newHeight;
        const tempCtx = tempCanvas.getContext('2d');

        // 고품질 리사이징
        tempCtx.imageSmoothingEnabled = true;
        tempCtx.imageSmoothingQuality = 'high';
        tempCtx.drawImage(canvas, 0, 0, newWidth, newHeight);

        // 원본 캔버스 크기 변경 및 복사
        canvas.width = newWidth;
        canvas.height = newHeight;
        ctx.drawImage(tempCanvas, 0, 0);
    }

    return canvas;
}

// 2026-11-15: 화면 인식 엔진을 한 번 띄워 재사용하는 방식을 시험했다가(같은 이미지 3.0초→2.4초)
// 퀴즈 화면을 인식하지 않는 문제가 생겨 캡처마다 새로 띄우는 예전 방식으로 되돌렸다.

// 기존 OCR 함수 (레거시)
async function captureAndOCRLegacy(isAutoMode = false) {
    if (!cameraStream) return;

    try {
        if (!isAutoMode) {
            cameraCaptureBtn.disabled = true;
        }
        // OCR 처리 중 텍스트 숨김
        // cameraLoading.style.display = 'block';

        // 선택 영역 가져오기
        const selectionRect = getSelectionRect();

        // 자동 모드이고 선택 영역이 없으면 저장된 영역 사용
        const captureRect = isAutoMode && !selectionRect ? savedSelectionRect : selectionRect;

        if (!captureRect && !isAutoMode) {
            alert('영역을 선택해주세요.');
            cameraLoading.style.display = 'none';
            cameraCaptureBtn.disabled = false;
            return;
        }

        // 비디오 프레임을 캔버스에 캡처
        const canvas = document.createElement('canvas');

        if (captureRect) {
            // 선택 영역만 캡처
            canvas.width = captureRect.width;
            canvas.height = captureRect.height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(
                cameraVideo,
                captureRect.x, captureRect.y, captureRect.width, captureRect.height,
                0, 0, captureRect.width, captureRect.height
            );
        } else {
            // 전체 화면 캡처 (영역 선택 안 함)
            canvas.width = cameraVideo.videoWidth;
            canvas.height = cameraVideo.videoHeight;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(cameraVideo, 0, 0, canvas.width, canvas.height);
        }

        rememberCapture(canvas); // AI 사진 질문용 원본 (전처리 전)

        // 이미지 전처리 적용 (OCR 성능 향상)
        preprocessImageForOCR(canvas);

        // 캔버스를 이미지로 변환
        const imageData = canvas.toDataURL('image/png');

        // Tesseract.js로 OCR 수행 (한국어 + 영어)
        const { data: { text } } = await Tesseract.recognize(imageData, 'kor+eng', {
            logger: m => {
                // OCR 처리 중 진행률 표시 숨김
                // if (m.status === 'recognizing text' && !isAutoMode) {
                //     cameraLoading.textContent = `OCR 처리 중... ${Math.round(m.progress * 100)}%`;
                // }
            },
            // OCR 정확도 향상을 위한 옵션
            tessedit_pageseg_mode: '6' // 단일 텍스트 블록으로 인식
        });

        // 보기 역추적 / 문제 수집 (원본 OCR 글자 기준). 처리됐으면 일반 검색 생략
        if (handleRawOcrText(text, isAutoMode, captureRect)) {
            cameraLoading.style.display = 'none';
            if (!isAutoMode) cameraCaptureBtn.disabled = false;
            return;
        }

        // 텍스트 정리
        let cleanedText = text.trim().replace(/\s+/g, ' ').replace(/\n/g, ' ');

        // OCR 후처리: 한자 → 한글 읽기 치환 (특수문자 제거로 한자가 공백으로 지워지기 전에 먼저)
        cleanedText = postProcessOCRText(cleanedText);

        // 특수문자 제거 (한글, 영문, 숫자, 기본 구두점만 유지)
        cleanedText = cleanedText.replace(/[^가-힣a-zA-Z0-9\s?.,!;:()[\]{}』」]/g, ' ');
        cleanedText = cleanedText.replace(/\s+/g, ' ').trim();

        // 음독 문제 감지
        const isPronunciationQuestion = cleanedText.includes('음독') ||
            cleanedText.includes('읽기') ||
            cleanedText.includes('독음') ||
            cleanedText.includes('읽으');
        // 선택지 추출을 위해 항상 originalText 전달
        const originalText = cleanedText;

        // 문제만 추출 (OCR 결과에서 문제 부분만 추출, 원본 텍스트 전달)
        cleanedText = extractQuestion(cleanedText, originalText);

        // 자동 모드일 때만 텍스트 변경 확인
        if (isAutoMode) {
            // 텍스트가 변경되었는지 확인 (추출된 문제 기준)
            if (cleanedText && cleanedText.length > 0 && cleanedText !== lastOCRText) {
                lastOCRText = cleanedText;
                // 자동 검색 수행 (검색창에 검색어 입력)
                processOCRResult(cleanedText, true);
            }
        } else {
            // 수동 모드: 첫 캡처 시 자동 모드 시작
            if (cleanedText && cleanedText.length > 0) {
                lastOCRText = cleanedText;
                savedSelectionRect = captureRect;
                processOCRResult(cleanedText, false);

                // 자동 캡처 모드 시작 (문제가 바뀔 때마다 자동 캡처)
                startAutoCapture();
            }
        }

        cameraLoading.style.display = 'none';

        if (!isAutoMode) {
            cameraCaptureBtn.disabled = false;
        }
    } catch (error) {
        console.error('OCR 처리 실패:', error);

        if (!isAutoMode) {
            let errorMessage = 'OCR 처리 중 오류가 발생했습니다.';

            if (error.message && error.message.includes('language')) {
                errorMessage = 'OCR 언어 데이터를 로드할 수 없습니다. 인터넷 연결을 확인해주세요.';
            } else if (error.message) {
                errorMessage = 'OCR 처리 실패: ' + error.message;
            }

            alert(errorMessage);
            cameraLoading.style.display = 'none';
            cameraLoading.textContent = 'OCR 처리 중...';
            cameraCaptureBtn.disabled = false;
        } else {
            cameraLoading.style.display = 'none';
        }
    }
}

// 문제만 추출하는 함수
// OCR 후처리: 한자 → 한글 변환 (일반적인 사자성어)
// 정규식 패턴 상수 (성능 최적화)
const HANJA_PATTERN = /[\u4E00-\u9FFF]{2,}/g;

function postProcessOCRText(text) {
    if (!text) return text;

    // 빠른 체크: 한자 문자가 있는지 먼저 확인 (성능 최적화)
    let hasHanja = false;
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        if (code >= 0x4E00 && code <= 0x9FFF) {
            hasHanja = true;
            break;
        }
    }

    // 한자가 없으면 즉시 반환 (성능 최적화)
    if (!hasHanja) return text;

    // OCR 후처리 (2): 한자를 '삭제'하지 않고 '한글 읽기'로 치환한다 (읽기 사전 1583자).
    // 이 함수는 특수문자 제거(한자가 공백으로 지워짐)보다 먼저 호출되어야 한다.
    // 사전에 없는 한자는 그대로 두고, 이후 검색 키 생성 단계에서 제외된다.
    if (typeof window !== 'undefined' && window.OcrPostproc && window.OcrPostproc.hanjaToReading) {
        return window.OcrPostproc.hanjaToReading(text);
    }

    // 폴백: 읽기 사전 모듈이 없을 때만 자주 나오는 사자성어 몇 개를 처리 (예전 동작)
    const hanjaToKorean = {
        '自業自得': '자업자득',
        '自業自破': '자업자파',
        '自業自困': '자업자곤',
        '自業自造': '자업자조',
        // 더 많은 매핑은 필요시 추가 가능
    };

    let processedText = text;

    // 한자 패턴 찾기 (유니코드 범위: \u4E00-\u9FFF)
    const hanjaMatches = text.match(HANJA_PATTERN);

    if (hanjaMatches) {
        hanjaMatches.forEach(hanja => {
            if (hanjaToKorean[hanja]) {
                // 한자를 한글 음독으로 교체
                processedText = processedText.replace(hanja, hanjaToKorean[hanja]);
            }
        });
    }

    return processedText;
}

function extractQuestion(text, originalText = null) {
    if (!text) return '';

    // 원본 텍스트가 없으면 현재 텍스트를 원본으로 사용
    const fullText = originalText || text;

    let cleaned = text.trim();

    // 1. 카테고리 정보 제거 (예: "클세사 : 규들레이")
    cleaned = cleaned.replace(/^[^:]*:\s*[^\[]*/g, '');

    // 2. 문제 번호 제거 - 다양한 패턴 처리
    // [문제 1], [문제1], [1], 문제』, 문제」, 문제:, 문제 등
    // "내 문제 10" 같은 패턴도 제거 (앞뒤 공백 처리)
    cleaned = cleaned.replace(/\[문제\s*\d+\]|\[\d+\]/g, '');
    cleaned = cleaned.replace(/\s*문제\s*\d+\s*/g, ' '); // "내 문제 10" 같은 패턴 제거
    cleaned = cleaned.replace(/문제[』」:：]\s*/g, ''); // 문제』, 문제」, 문제: 제거
    cleaned = cleaned.replace(/^문제\s+/g, ''); // 시작 부분의 "문제 " 제거

    // 음독 문제 감지
    const isPronunciationQuestion = cleaned.includes('음독') ||
        cleaned.includes('읽기') ||
        cleaned.includes('독음') ||
        cleaned.includes('읽으');

    // 3. 물음표를 기준으로 문제와 선택지/정답 분리 (가장 중요)
    const questionMarkIndex = cleaned.indexOf('?');
    let questionEndIndex = -1;
    let questionText = '';
    let choicesText = '';

    if (questionMarkIndex !== -1) {
        questionEndIndex = questionMarkIndex + 1;
        questionText = cleaned.substring(0, questionEndIndex);
        choicesText = cleaned.substring(questionEndIndex);
    } else {
        // 물음표가 없으면 "정답", "답", "해설" 등의 키워드로 분리
        const answerKeywords = ['정답', '답', '해설', '해답', '답안', '정답:', '답:', '해설:'];
        for (const keyword of answerKeywords) {
            const keywordIndex = cleaned.toLowerCase().indexOf(keyword.toLowerCase());
            if (keywordIndex !== -1) {
                questionEndIndex = keywordIndex;
                questionText = cleaned.substring(0, keywordIndex);
                choicesText = cleaned.substring(keywordIndex);
                break;
            }
        }
        if (questionEndIndex === -1) {
            questionText = cleaned;
        }
    }

    // 원본 텍스트에서 선택지 영역 추출 (선택지 키워드 추출용)
    const fullCleaned = fullText.trim().replace(/\s+/g, ' ').replace(/\n/g, ' ');
    const fullQuestionEndIndex = fullCleaned.indexOf('?') !== -1
        ? fullCleaned.indexOf('?') + 1
        : (fullCleaned.toLowerCase().indexOf('정답') !== -1
            ? fullCleaned.toLowerCase().indexOf('정답')
            : fullCleaned.length);
    const answerSection = fullCleaned.substring(fullQuestionEndIndex);

    // 음독 문제인 경우 선택지에서 한글 음독 추출 (개선 버전)
    if (isPronunciationQuestion && questionEndIndex !== -1) {
        // 1. 문제 텍스트에서 한자 제거 (한글만 남기기)
        const questionWithoutHanja = questionText.replace(/[\u4E00-\u9FFF]/g, '').trim();

        // 2. 선택지 영역에서 한자 제거 (한글 음독만 남기기)
        const answerSectionWithoutHanja = answerSection.replace(/[\u4E00-\u9FFF]/g, ' ').trim();

        // 3. 일반 문제와 동일한 선택지 패턴 매칭 사용 (더 정확함)
        const choicePatterns = [
            /\d+[\.\)]\s*([가-힣]{2,})/g,  // "1. 자업자득", "1) 자업자득"
            /[①②③④⑤⑥⑦⑧⑨⑩]\s*([가-힣]{2,})/g,  // "① 자업자득"
            /([가-힣]{3,8})(?=\s|$|,|\.|\))/g  // 연속된 한글 (사자성어)
        ];

        const pronunciations = new Set();

        // 선택지 패턴으로 추출
        choicePatterns.forEach(pattern => {
            pattern.lastIndex = 0;
            let match;
            while ((match = pattern.exec(answerSectionWithoutHanja)) !== null) {
                const pron = match[1]?.trim();
                if (pron && pron.length >= 2 && pron.length <= 8) {
                    pronunciations.add(pron);
                }
            }
        });

        // 한자 제거된 선택지 영역에서 직접 한글 추출 (백업)
        if (pronunciations.size === 0) {
            const directMatches = answerSectionWithoutHanja.match(/[가-힣]{3,8}/g);
            if (directMatches) {
                directMatches.forEach(m => {
                    if (m.length >= 3 && m.length <= 8) {
                        pronunciations.add(m);
                    }
                });
            }
        }

        // 문제 텍스트에서 이미 추출된 한글 음독도 추가
        const questionPronunciations = questionWithoutHanja.match(/[가-힣]{3,8}/g);
        if (questionPronunciations) {
            questionPronunciations.forEach(p => {
                if (p.length >= 3 && p.length <= 8) {
                    pronunciations.add(p);
                }
            });
        }

        // 최종 검색어 구성: 한자 제거된 문제 + 추출된 음독들
        const extractedPronunciations = Array.from(pronunciations).slice(0, 6);
        if (extractedPronunciations.length > 0) {
            questionText = questionWithoutHanja + ' ' + extractedPronunciations.join(' ');
        } else {
            // 음독을 못 찾았어도 한자 제거된 문제로라도 검색
            questionText = questionWithoutHanja;
        }
    } else if (!isPronunciationQuestion) {
        // 선택지에서 의미 있는 키워드 추출 (2글자 이상, 단일 문자 제외)
        // answerSection을 우선 사용 (원본 텍스트에서 직접 추출)
        const textToSearch = answerSection && answerSection.length > 0 ? answerSection : choicesText;

        if (textToSearch && textToSearch.length > 0) {
            // 선택지 패턴: "1. 내용", "2. 내용", "① 내용", "② 내용" 등
            const choicePatterns = [
                /\d+\.\s*([가-힣a-zA-Z0-9]{2,})/g,  // "1. 내용"
                /[①②③④⑤⑥⑦⑧⑨⑩]\s*([가-힣a-zA-Z0-9]{2,})/g  // "① 내용"
            ];

            const extractedChoices = [];
            choicePatterns.forEach(pattern => {
                // 정규식의 lastIndex 초기화
                pattern.lastIndex = 0;
                let match;
                while ((match = pattern.exec(textToSearch)) !== null) {
                    const choiceContent = match[1]?.trim();
                    // 단일 문자(a, b, c, d) 제외, 2글자 이상만, 한글/영문/숫자 포함
                    if (choiceContent && choiceContent.length >= 2 && !/^[a-z]$/i.test(choiceContent)) {
                        extractedChoices.push(choiceContent);
                    }
                }
            });

            // 선택지 키워드를 문제 텍스트에 추가 (검색 정확도 향상)
            if (extractedChoices.length > 0) {
                // 중복 제거 후 추가 (구분자로 표시하여 나중에 가중치 적용)
                const uniqueChoices = [...new Set(extractedChoices)];
                questionText = questionText + ' |CHOICES| ' + uniqueChoices.join(' ');
            }
        }
    }

    cleaned = questionText;

    // 5. 정답 관련 키워드 제거 (물음표 이후에 남아있을 수 있는 경우)
    cleaned = cleaned.replace(/정답.*$/i, '');
    cleaned = cleaned.replace(/답.*$/i, '');
    cleaned = cleaned.replace(/해설.*$/i, '');

    // 6. 불필요한 공백 정리
    cleaned = cleaned.replace(/\s+/g, ' ').trim();

    // 7. OCR 오류 개선 (일반적인 패턴)
    cleaned = cleaned.replace(/FIFAEEY/gi, 'FIFA');
    cleaned = cleaned.replace(/월드\s*$/g, '월드컵');

    // OCR 오류 패턴 교정 (띄어쓰기 오류 등)
    cleaned = cleaned.replace(/고\s*치약/g, '고치는 약');
    cleaned = cleaned.replace(/고치약/g, '고치는 약');
    cleaned = cleaned.replace(/\s*치약\s*없다/g, ' 약 없다');

    // 8. 문제가 너무 짧으면 원본 반환 (필터링이 너무 강했을 경우)
    if (cleaned.length < 5) {
        // 원본에서 최소한의 정리만 수행
        cleaned = text.trim().replace(/\s+/g, ' ');
        // 물음표 이후 제거
        const qIndex = cleaned.indexOf('?');
        if (qIndex !== -1) {
            cleaned = cleaned.substring(0, qIndex + 1);
        }
        // 문제』 같은 패턴 제거
        cleaned = cleaned.replace(/문제[』」:：]\s*/g, '');
        cleaned = cleaned.replace(/^문제\s+/g, '');
    }

    return cleaned;
}

// 연속된 1글자 한글을 병합하는 함수 (OCR 띄어쓰기 문제 해결)
function mergeConsecutiveSingleChars(keywords) {
    const merged = [];
    let buffer = '';

    keywords.forEach(keyword => {
        if (keyword.length === 1 && /^[가-힣]$/.test(keyword)) {
            buffer += keyword;
        } else {
            if (buffer.length >= 2) {
                merged.push(buffer);
            }
            buffer = '';
        }
    });

    if (buffer.length >= 2) {
        merged.push(buffer);
    }

    return merged;
}

// 핵심 키워드만 추출하는 함수
function extractKeywords(text) {
    if (!text) return [];

    // 1. 문제만 추출 (이미 extractQuestion으로 처리된 경우)
    let cleaned = text.trim();

    // 2. 물음표, 특수문자 제거 (단, 숫자는 유지)
    // 대괄호는 공백으로 변환하여 단어 분리 개선
    cleaned = cleaned.replace(/[?.,!;:(){}』」]/g, ' ');
    cleaned = cleaned.replace(/[\[\]]/g, ' '); // 대괄호는 공백으로

    // 3. 접속사 및 불필요한 단어 제거 (단어 단위로)
    const conjunctions = ['그리고', '또한', '또는', '하지만', '그러나', '그런데', '따라서', '그래서', '그러므로', '그러면', '만약', '만일', '만약에'];
    conjunctions.forEach(conj => {
        // 단어 단위로만 제거 (공백으로 구분된)
        const escaped = conj.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(`(^|\\s)${escaped}(\\s|$)`, 'gi');
        cleaned = cleaned.replace(regex, ' ');
    });

    // 4. 조사 제거 제거 (테스트용 - 조사 제거 없이 검색)
    // 동사 어미 보호 리스트 (조사로 오인식 방지)
    // const verbEndings = ['고치는', '고치고', '고쳐서', '고쳐', '고친', '고칠', '고친다', '고친다면', '고치면', '고치니', '고치며', '고치면서'];
    // const particles = ['은', '는', '이', '가', '을', '를', '의', '에', '에서', '와', '과', '도', '만', '조차', '까지', '부터', '에게', '한테', '께', '로', '으로', '처럼', '같이', '만큼', '보다'];
    // 
    // particles.forEach(particle => {
    //     // 동사 어미 보호: 동사 어미 패턴이 포함된 경우 조사 제거 건너뛰기
    //     const isVerbEnding = verbEndings.some(ending => cleaned.includes(ending));
    //     if (isVerbEnding && particle === '는') {
    //         // "고치는" 같은 동사 어미는 보호
    //         return;
    //     }
    //     
    //     // 단어 끝에 붙은 조사만 제거 (최소 2글자 이상인 단어에서만)
    //     const escapedParticle = particle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    //     const regex = new RegExp(`([가-힣a-zA-Z0-9]{2,})${escapedParticle}(?=\\s|$)`, 'g');
    //     cleaned = cleaned.replace(regex, '$1');
    //     // 단독으로 있는 조사 제거
    //     const regex2 = new RegExp(`(^|\\s)${escapedParticle}(\\s|$)`, 'g');
    //     cleaned = cleaned.replace(regex2, ' ');
    // });

    // 5. 공백 정리
    cleaned = cleaned.replace(/\s+/g, ' ').trim();

    // 5-1. 공백 제거 버전 생성 (OCR 띄어쓰기 대응)
    const cleanedNoSpace = cleaned.replace(/\s+/g, '');

    // 6. 키워드 추출 (1글자 필터링 완화, 선택지 노이즈 제거)
    const keywords = cleaned.split(' ')
        .filter(word => {
            const trimmed = word.trim();
            // 빈 문자열 제거
            if (trimmed.length === 0) return false;

            // 단일 영문자 제거 (a, b, c, d 같은 선택지 번호)
            if (trimmed.length === 1 && /^[a-z]$/i.test(trimmed)) {
                return false;
            }

            // 1글자 단어 처리
            if (trimmed.length === 1) {
                // 숫자는 항상 포함
                if (/^\d$/.test(trimmed)) return true;
                // 한글 1글자는 제거 (병합 버전이 있으므로)
                return false;
            }

            // 2글자 이상인 경우
            // 너무 짧은 영문 조합 제거 (aa, bb 같은 노이즈)
            if (trimmed.length === 2 && /^[a-z]{2}$/i.test(trimmed) && trimmed[0] === trimmed[1]) {
                return false;
            }

            return true;
        })
        .map(word => word.trim().toLowerCase())
        .filter(word => word.length > 0);

    // 7. 연속된 1글자 한글 병합 (OCR 띄어쓰기 대응)
    const singleChars = cleaned.split(' ')
        .filter(w => w.length === 1 && /^[가-힣]$/.test(w));
    const mergedKeywords = mergeConsecutiveSingleChars(singleChars);
    keywords.push(...mergedKeywords);

    // 8. 공백 제거 버전 추가 (OCR 띄어쓰기 대응)
    if (cleanedNoSpace.length >= 2) {
        keywords.push(cleanedNoSpace);
    }

    // 9. 중복 제거
    return [...new Set(keywords)];
}

// 키워드 추출 헬퍼 함수 (기존 extractKeywords 로직 재사용)
function extractKeywordsFromText(text) {
    if (!text) return [];

    let cleaned = text.trim();

    // 물음표, 특수문자 제거
    cleaned = cleaned.replace(/[?.,!;:(){}』」]/g, ' ');
    cleaned = cleaned.replace(/[\[\]]/g, ' ');

    // 접속사 및 불필요한 단어 제거
    const conjunctions = ['그리고', '또한', '또는', '하지만', '그러나', '그런데', '따라서', '그래서', '그러므로', '그러면', '만약', '만일', '만약에'];
    conjunctions.forEach(conj => {
        const escaped = conj.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(`(^|\\s)${escaped}(\\s|$)`, 'gi');
        cleaned = cleaned.replace(regex, ' ');
    });

    // 조사 제거 제거 (테스트용 - 조사 제거 없이 검색)
    // const verbEndings = ['고치는', '고치고', '고쳐서', '고쳐', '고친', '고칠', '고친다', '고친다면', '고치면', '고치니', '고치며', '고치면서'];
    // const particles = ['은', '는', '이', '가', '을', '를', '의', '에', '에서', '와', '과', '도', '만', '조차', '까지', '부터', '에게', '한테', '께', '로', '으로', '처럼', '같이', '만큼', '보다'];
    // 
    // particles.forEach(particle => {
    //     const isVerbEnding = verbEndings.some(ending => cleaned.includes(ending));
    //     if (isVerbEnding && particle === '는') {
    //         return;
    //     }
    //     
    //     const escapedParticle = particle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    //     const regex = new RegExp(`([가-힣a-zA-Z0-9]{2,})${escapedParticle}(?=\\s|$)`, 'g');
    //     cleaned = cleaned.replace(regex, '$1');
    //     const regex2 = new RegExp(`(^|\\s)${escapedParticle}(\\s|$)`, 'g');
    //     cleaned = cleaned.replace(regex2, ' ');
    // });

    // 공백 정리
    cleaned = cleaned.replace(/\s+/g, ' ').trim();

    // 키워드 추출
    const keywords = cleaned.split(' ')
        .filter(word => {
            const trimmed = word.trim();
            if (trimmed.length === 0) return false;

            if (trimmed.length === 1 && /^[a-z]$/i.test(trimmed)) {
                return false;
            }

            if (trimmed.length === 1) {
                if (/^\d$/.test(trimmed)) return true;
                if (/^[가-힣]$/.test(trimmed)) return true;
                return false;
            }

            if (trimmed.length === 2 && /^[a-z]{2}$/i.test(trimmed) && trimmed[0] === trimmed[1]) {
                return false;
            }

            return true;
        })
        .map(word => word.trim().toLowerCase())
        .filter(word => word.length > 0);

    return [...new Set(keywords)];
}

// 문제와 선택지 키워드를 구분하여 추출하는 함수 (가중치 적용용)
function extractKeywordsWithWeights(text) {
    if (!text) return { questionKeywords: [], choiceKeywords: [] };

    // 선택지 구분자로 분리
    const parts = text.split('|CHOICES|');
    const questionPart = parts[0]?.trim() || text;
    const choicePart = parts[1]?.trim() || '';

    // 문제 키워드 추출
    const questionKeywords = extractKeywordsFromText(questionPart);

    // 선택지 키워드 추출
    const choiceKeywords = choicePart ? extractKeywordsFromText(choicePart) : [];

    return { questionKeywords, choiceKeywords };
}

const LONG_QUERY_THRESHOLD = 12;
const LONG_QUERY_SPLIT_REGEX = /(무엇이라할까요|무엇이라할까|무엇이라고할까요|무엇이라고|무엇이라|무엇인가요|무엇일까요|무엇일까|무엇인가|무엇인지|무엇입니까|무엇을|무엇이|무엇은|누구인가요|누구일까요|어디인가요|언제인가요|어떻게|왜인가요|어떤가요|어떤가|어떤가요|어떤가요|어떤가요)/gi;
const SEARCH_NOISE_PREFIX_PATTERNS = [
    /^출제자[가-힣0-9a-z]*/,
    /^정답[가-힣0-9a-z]*/,
    /^문제[가-힣0-9a-z]*/,
    /^카테고리[가-힣0-9a-z]*/,
    /^출처[가-힣0-9a-z]*/
];

function removeNoisePrefixes(token) {
    let cleaned = token;
    SEARCH_NOISE_PREFIX_PATTERNS.forEach(pattern => {
        cleaned = cleaned.replace(pattern, '');
    });
    return cleaned;
}

function splitLongKeyword(keyword) {
    const tokens = [];
    const lowerKeyword = keyword.toLowerCase();
    LONG_QUERY_SPLIT_REGEX.lastIndex = 0;
    let lastIndex = 0;
    let match;

    while ((match = LONG_QUERY_SPLIT_REGEX.exec(lowerKeyword)) !== null) {
        const start = match.index;
        if (start > lastIndex) {
            const before = lowerKeyword.slice(lastIndex, start);
            if (before.length >= 2) {
                tokens.push(before);
            }
        }

        const matched = match[0];
        if (matched.length >= 2) {
            tokens.push(matched);
        }
        lastIndex = start + matched.length;
    }

    if (lastIndex < lowerKeyword.length) {
        const tail = lowerKeyword.slice(lastIndex);
        if (tail.length >= 2) {
            tokens.push(tail);
        }
    }

    if (tokens.length === 0) {
        const chunkSize = 3;
        for (let index = 0; index < lowerKeyword.length; index += chunkSize) {
            const chunk = lowerKeyword.slice(index, index + chunkSize);
            if (chunk.length >= 2) {
                tokens.push(chunk);
            }
        }
    }

    return [...new Set(tokens)];
}

function tokenizeSearchTerm(term) {
    const trimmed = term.trim();
    if (trimmed.length === 0) {
        return [];
    }

    const basicTokens = trimmed
        .split(/\s+/)
        .filter(word => word.length > 0)
        .map(word => word.toLowerCase());

    if (basicTokens.length > 1) {
        return [...new Set(basicTokens)];
    }

    const [singleToken] = basicTokens;
    if (!singleToken) {
        return [];
    }

    const noiseRemoved = removeNoisePrefixes(singleToken).replace(/[^가-힣0-9a-z]/g, '');
    const target = noiseRemoved.length > 0 ? noiseRemoved : singleToken;

    if (target.length < LONG_QUERY_THRESHOLD) {
        return [...new Set([target.toLowerCase()])];
    }

    const splitted = splitLongKeyword(target);
    return splitted.length > 0 ? splitted : [...new Set([target.toLowerCase()])];
}

function shouldForceFlexibleMatching(searchTerm, keywords) {
    const trimmed = searchTerm.trim();
    if (trimmed.length === 0) {
        return false;
    }
    const hasSpace = /\s/.test(trimmed);
    return !hasSpace && trimmed.length >= LONG_QUERY_THRESHOLD && keywords.length <= 1;
}

// 키워드 기반 검색 함수 (정확히 일치하는 문제만 검색)
function searchByKeywords(keywords, question, answer, isJokboMode = false) {
    if (keywords.length === 0) return false;

    const questionLower = question.toLowerCase();
    const answerLower = answer.toLowerCase();

    if (isJokboMode) {
        // 자동족보 모드: 키워드 중 일부만 포함되어도 검색 (OR 조건)
        // 또는 키워드의 일부만 매칭되어도 검색
        const result = keywords.some(keyword => {
            const keywordLower = keyword.toLowerCase();
            let matched = false;
            let matchType = '';

            // 1. 정확한 단어 매칭
            const escapedKeyword = escapeRegex(keyword);
            const wordRegex = new RegExp(`(^|\\s)${escapedKeyword}(\\s|[?!.,;]|$)`, 'i');
            if (wordRegex.test(questionLower) || wordRegex.test(answerLower)) {
                matched = true;
                matchType = '정확한 단어 매칭';
            }

            // 2. 공백 제거 버전으로 확인
            if (!matched) {
                const questionNoSpace = questionLower.replace(/\s+/g, '');
                const answerNoSpace = answerLower.replace(/\s+/g, '');
                const keywordNoSpace = keywordLower.replace(/\s+/g, '');
                if (questionNoSpace.includes(keywordNoSpace) || answerNoSpace.includes(keywordNoSpace)) {
                    matched = true;
                    matchType = '공백 제거 매칭';
                }
            }

            // 3. 부분 문자열 매칭 (키워드의 일부만 포함되어도 검색)
            // 키워드 길이에 따라 차등 적용
            if (!matched && keyword.length >= 4) {
                // 키워드 길이별 최소 매칭 비율
                let minMatchRatio;
                if (keyword.length <= 3) {
                    minMatchRatio = 1.0;  // 100% 매칭 필요
                } else if (keyword.length <= 6) {
                    minMatchRatio = 0.8;  // 80% 매칭
                } else {
                    minMatchRatio = 0.7;  // 70% 매칭
                }
                const minLength = Math.max(3, Math.floor(keyword.length * minMatchRatio));

                for (let i = 0; i <= keyword.length - minLength; i++) {
                    const substring = keyword.substring(i, i + minLength);
                    if (questionLower.includes(substring) || answerLower.includes(substring)) {
                        matched = true;
                        matchType = '부분 문자열 매칭';
                        break;
                    }
                }
            }

            // 4. 키워드가 2글자 이상이면 직접 포함 여부 확인
            if (!matched && keyword.length >= 2) {
                if (questionLower.includes(keywordLower) || answerLower.includes(keywordLower)) {
                    matched = true;
                    matchType = '직접 포함 매칭';
                }
            }

            // 디버깅 로그 (자동족보 모드에서만)
            if (window.QPLAY_DEBUG) {
                console.log(`[검색 디버그] 키워드: "${keyword}" | 매칭: ${matched ? '✅' : '❌'} | 방식: ${matchType || '매칭 실패'}`);
                if (!matched) {
                    console.log(`  - 문제: "${question.substring(0, 50)}..."`);
                    console.log(`  - 답: "${answer}"`);
                }
            }

            return matched;
        });

        // 전체 결과 로그
        if (window.QPLAY_DEBUG && result) {
            console.log(`[검색 디버그] ✅ 최종 매칭 성공 | 문제: "${question.substring(0, 50)}..."`);
        }

        return result;
    } else {
        // 기존 로직: 모든 키워드가 포함되어야 함 (AND 조건)
        return keywords.every(keyword => {
            // 키워드가 단어 단위로 포함되는지 확인 (정확한 단어 매칭)
            const escapedKeyword = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const regex = new RegExp(`(^|\\s)${escapedKeyword}(\\s|$)`, 'i');
            const exactMatch = regex.test(questionLower) || regex.test(answerLower);

            // 정확한 단어 매칭이 실패했을 때, 공백 제거 버전으로도 확인
            // 예: '근로자가연' 입력 시 '근로자가 연간'에서 공백 제거 후 '근로자가연간'과 비교
            // 또는 'a>b' 검색 시 'a> b'를 찾을 수 있도록 키워드에서도 공백 제거
            if (!exactMatch) {
                const questionNoSpace = questionLower.replace(/\s+/g, '');
                const answerNoSpace = answerLower.replace(/\s+/g, '');
                const keywordNoSpace = keyword.replace(/\s+/g, '');
                return questionNoSpace.includes(keywordNoSpace) || answerNoSpace.includes(keywordNoSpace);
            }

            return exactMatch;
        });
    }
}

// 일치도 점수 계산 함수 (자동족보 모드용)
function calculateMatchScore(keywords, question, answer) {
    if (keywords.length === 0) return 0;

    const questionLower = question.toLowerCase();
    const answerLower = answer.toLowerCase();
    let totalScore = 0;
    let matchedKeywords = 0;

    // 검색어 전체를 하나의 문자열로 합친 버전도 고려
    const fullSearchTerm = keywords.join(' ').toLowerCase();
    const questionNoSpace = questionLower.replace(/\s+/g, '');
    const answerNoSpace = answerLower.replace(/\s+/g, '');
    const fullSearchNoSpace = fullSearchTerm.replace(/\s+/g, '');

    // 전체 검색어가 포함되면 매우 높은 점수 (200점)
    if (questionLower.includes(fullSearchTerm) || answerLower.includes(fullSearchTerm)) {
        totalScore += 200;
    } else if (questionNoSpace.includes(fullSearchNoSpace) || answerNoSpace.includes(fullSearchNoSpace)) {
        totalScore += 150;
    }

    // 각 키워드별 점수 계산
    keywords.forEach(keyword => {
        const keywordLower = keyword.toLowerCase();
        let keywordScore = 0;
        let matched = false;

        // 정확한 단어 매칭
        const escapedKeyword = escapeRegex(keyword);
        const wordRegex = new RegExp(`(^|\\s)${escapedKeyword}(\\s|$)`, 'i');
        const exactMatchInQuestion = wordRegex.test(questionLower);
        const exactMatchInAnswer = wordRegex.test(answerLower);

        if (exactMatchInQuestion || exactMatchInAnswer) {
            keywordScore = 100;
            matched = true;
            if (exactMatchInQuestion && exactMatchInAnswer) {
                keywordScore = 150;
            }
        } else {
            // 공백 제거 버전
            const keywordNoSpace = keywordLower.replace(/\s+/g, '');
            const noSpaceMatchInQuestion = questionNoSpace.includes(keywordNoSpace);
            const noSpaceMatchInAnswer = answerNoSpace.includes(keywordNoSpace);

            if (noSpaceMatchInQuestion || noSpaceMatchInAnswer) {
                keywordScore = 80;
                matched = true;
                if (noSpaceMatchInQuestion && noSpaceMatchInAnswer) {
                    keywordScore = 120;
                }
            } else if (keyword.length >= 2) {
                // 부분 매칭
                if (questionLower.includes(keywordLower) || answerLower.includes(keywordLower)) {
                    keywordScore = 30;
                    matched = true;
                }
            }
        }

        if (matched) {
            // 키워드 길이 가중치
            keywordScore *= (1 + keyword.length * 0.1);
            totalScore += keywordScore;
            matchedKeywords++;
        }
    });

    // 매칭된 키워드 수에 비례한 보너스 (곱하기 대신 더하기로 변경)
    // 매칭된 키워드가 많을수록 보너스 추가
    const matchRatio = matchedKeywords / keywords.length;
    totalScore += totalScore * (matchRatio * 0.3); // 매칭 비율에 따른 보너스 추가

    // 추가로 매칭된 키워드 수에 비례한 고정 보너스
    totalScore += matchedKeywords * 10;

    return totalScore;
}

// 일치도 점수 계산 함수 (문제/선택지 키워드 가중치 적용)
function calculateMatchScoreWithWeights(questionKeywords, choiceKeywords, question, answer) {
    const allQuestionKeywords = questionKeywords || [];
    const allChoiceKeywords = choiceKeywords || [];

    if (allQuestionKeywords.length === 0 && allChoiceKeywords.length === 0) return 0;

    const questionLower = question.toLowerCase();
    const answerLower = answer.toLowerCase();
    let totalScore = 0;
    let matchedQuestionKeywords = 0;
    let matchedChoiceKeywords = 0;

    // 문제 키워드 점수 계산 (높은 가중치)
    allQuestionKeywords.forEach(keyword => {
        const keywordLower = keyword.toLowerCase();
        let keywordScore = 0;
        let matched = false;

        const escapedKeyword = escapeRegex(keyword);
        const wordRegex = new RegExp(`(^|\\s)${escapedKeyword}(\\s|$)`, 'i');
        const exactMatchInQuestion = wordRegex.test(questionLower);
        const exactMatchInAnswer = wordRegex.test(answerLower);

        if (exactMatchInQuestion || exactMatchInAnswer) {
            keywordScore = 100; // 문제 키워드 기본 점수
            matched = true;
            if (exactMatchInQuestion && exactMatchInAnswer) {
                keywordScore = 150;
            }
        } else {
            const keywordNoSpace = keywordLower.replace(/\s+/g, '');
            const questionNoSpace = questionLower.replace(/\s+/g, '');
            const answerNoSpace = answerLower.replace(/\s+/g, '');
            const noSpaceMatchInQuestion = questionNoSpace.includes(keywordNoSpace);
            const noSpaceMatchInAnswer = answerNoSpace.includes(keywordNoSpace);

            if (noSpaceMatchInQuestion || noSpaceMatchInAnswer) {
                keywordScore = 80;
                matched = true;
                if (noSpaceMatchInQuestion && noSpaceMatchInAnswer) {
                    keywordScore = 120;
                }
            } else if (keyword.length >= 2) {
                if (questionLower.includes(keywordLower) || answerLower.includes(keywordLower)) {
                    keywordScore = 30;
                    matched = true;
                }
            }
        }

        if (matched) {
            keywordScore *= (1 + keyword.length * 0.1);
            totalScore += keywordScore;
            matchedQuestionKeywords++;
        }
    });

    // 선택지 키워드 점수 계산 (낮은 가중치: 0.3배)
    allChoiceKeywords.forEach(keyword => {
        const keywordLower = keyword.toLowerCase();
        let keywordScore = 0;
        let matched = false;

        const escapedKeyword = escapeRegex(keyword);
        const wordRegex = new RegExp(`(^|\\s)${escapedKeyword}(\\s|$)`, 'i');
        const exactMatchInQuestion = wordRegex.test(questionLower);
        const exactMatchInAnswer = wordRegex.test(answerLower);

        if (exactMatchInQuestion || exactMatchInAnswer) {
            keywordScore = 30; // 선택지 키워드 기본 점수 (문제의 30%)
            matched = true;
            if (exactMatchInQuestion && exactMatchInAnswer) {
                keywordScore = 45;
            }
        } else {
            const keywordNoSpace = keywordLower.replace(/\s+/g, '');
            const questionNoSpace = questionLower.replace(/\s+/g, '');
            const answerNoSpace = answerLower.replace(/\s+/g, '');
            const noSpaceMatchInQuestion = questionNoSpace.includes(keywordNoSpace);
            const noSpaceMatchInAnswer = answerNoSpace.includes(keywordNoSpace);

            if (noSpaceMatchInQuestion || noSpaceMatchInAnswer) {
                keywordScore = 24;
                matched = true;
                if (noSpaceMatchInQuestion && noSpaceMatchInAnswer) {
                    keywordScore = 36;
                }
            } else if (keyword.length >= 2) {
                if (questionLower.includes(keywordLower) || answerLower.includes(keywordLower)) {
                    keywordScore = 9; // 선택지 부분 매칭 (문제의 30%)
                    matched = true;
                }
            }
        }

        if (matched) {
            keywordScore *= (1 + keyword.length * 0.1);
            totalScore += keywordScore;
            matchedChoiceKeywords++;
        }
    });

    // 매칭 비율 보너스 (문제 키워드에 더 높은 가중치)
    const questionMatchRatio = allQuestionKeywords.length > 0 ? matchedQuestionKeywords / allQuestionKeywords.length : 0;
    const choiceMatchRatio = allChoiceKeywords.length > 0 ? matchedChoiceKeywords / allChoiceKeywords.length : 0;

    // 문제 키워드 매칭 비율이 높을수록 보너스
    totalScore += totalScore * (questionMatchRatio * 0.3);
    totalScore += matchedQuestionKeywords * 10;
    totalScore += matchedChoiceKeywords * 3; // 선택지 키워드는 낮은 보너스

    return totalScore;
}

// OCR 결과를 검색창에 입력하고 검색 실행
function processOCRResult(text, isAutoMode = false) {
    // 텍스트 정리 (이미 extractQuestion으로 처리된 경우도 있음)
    let cleanedText = text.trim().replace(/\s+/g, ' ').replace(/\n/g, ' ');

    // 이미 |CHOICES| 구분자가 있으면 이미 처리된 텍스트
    const isAlreadyProcessed = cleanedText.includes('|CHOICES|');

    // 문제만 추출 (아직 처리되지 않은 경우)
    if (!isAlreadyProcessed && (!cleanedText.includes('?') || cleanedText.includes('문제') || cleanedText.includes('['))) {
        // 원본 텍스트를 originalText로 전달하여 선택지 추출 가능하도록 함
        cleanedText = extractQuestion(cleanedText, text);
    }

    if (cleanedText && cleanedText.length > 0) {
        // 키워드 추출 (가중치 적용 버전 사용)
        const { questionKeywords, choiceKeywords } = extractKeywordsWithWeights(cleanedText);

        // 검색창에는 문제 키워드만 표시
        const allKeywords = [...questionKeywords, ...choiceKeywords];
        const searchKeywords = questionKeywords.length > 0 ? questionKeywords : allKeywords;

        // 키워드 추출 실패 시 대체 로직 (기존 방식)
        if (searchKeywords.length === 0) {
            const fallbackText = cleanedText.replace(/[?.,!;:()[\]{}』」]/g, ' ').trim();
            const fallbackKeywords = fallbackText.split(' ')
                .filter(word => word.length >= 2)
                .map(word => word.toLowerCase())
                .filter(word => word.length > 0);
            questionKeywords.push(...fallbackKeywords);
        }

        // 디버깅 로그 (개발 환경에서만)
        if (!isAutoMode) {
            console.log('OCR 결과:', text);
            console.log('추출된 문제:', cleanedText);
            console.log('문제 키워드:', questionKeywords);
            console.log('선택지 키워드:', choiceKeywords);
        }

        // 검색창에는 문제 키워드만 표시
        const searchTerm = questionKeywords.length > 0 ? questionKeywords.join(' ') : allKeywords.join(' ');
        if (searchInput) {
            searchInput.value = searchTerm;
        }
        currentSearchTerm = searchTerm;
        displayedCount = 0;

        if (clearSearchBtn) {
            clearSearchBtn.classList.add('show');
        }

        // 키워드 정보를 전역 변수에 저장 (performSearch에서 사용)
        window.currentQuestionKeywords = questionKeywords;
        window.currentChoiceKeywords = choiceKeywords;

        // 검색 결과를 화면 문제 전체와 비교해 다시 줄 세울 때 쓰는 기준 (rerankByWholeQuestion)
        window.currentOcrQuestion = aiQuestionFromOcrRaw(cleanedText);

        // 검색 실행 (자동복사는 아래에서 '같은 문제'일 때만)
        suppressSearchAutoCopy = true;
        try { performSearch(); } finally { suppressSearchAutoCopy = false; }

        // 족보에 없으면 AI에게 물어본다 (검색은 비슷한 단어만 있어도 결과를 내므로, 1~5등이 진짜 같은 문제인지 본다)
        const aiQ = aiQuestionFromOcr(cleanedText);
        maybeSaveSample(aiQ);
        const rawQ = aiQuestionFromOcrRaw(cleanedText);
        const match = rawQ ? jokboMatch(rawQ.question, allFilteredResults, rawQ.choices) : null;
        if (match) {
            autoCopyIfKkong(match.answer, '족보');
        } else if (aiQ && aiQ.vision) {
            askAiVision(aiQ);
        } else if (aiQ) {
            aiQ.fromOcr = true;
            askAi(aiQ);
        }

        // 문제 수집기에 상위 답 전달 (정답 화면에서 족보가 맞았는지 판단용)
        if (window.QplayCollect) {
            window.QplayCollect.setMatchedAnswers(allFilteredResults.slice(0, 5).map(r => r.answer));
        }

        // 검색 결과 확인 (검색 결과가 나왔으면 자동 캡처 중지 - 단, 중단없이 체크박스가 체크되어 있으면 중지하지 않음)
        setTimeout(() => {
            if (allFilteredResults.length > 0 && isAutoCaptureMode) {
                // 중단없이 체크박스가 체크되어 있으면 자동 캡처 계속
                const shouldContinue = cameraContinueCheckbox && cameraContinueCheckbox.checked;
                if (!shouldContinue) {
                    stopAutoCapture();
                    if (!isAutoMode) {
                        showNotification('검색 결과를 찾았습니다. 자동 캡처가 중지되었습니다.');
                    }
                }
            }
        }, 100);

        // 알림 표시
        if (!isAutoMode) {
            showNotification('문제를 인식했습니다');
        } else {
            showNotification('문제가 업데이트되었습니다');
        }
    } else {
        if (!isAutoMode) {
            alert('텍스트를 인식할 수 없습니다. 다시 시도해주세요.');
            cameraLoading.style.display = 'none';
            cameraLoading.textContent = 'OCR 처리 중...';
            cameraCaptureBtn.disabled = false;
        }
    }
}


// 검색 관련 변수 선언 (전역)
let searchInput = null;
let clearSearchBtn = null;

// 검색 기능 초기화
function initSearch() {
    searchInput = document.getElementById('searchInput');
    clearSearchBtn = document.getElementById('clearSearchBtn');

    if (!searchInput || !clearSearchBtn) {
        console.error('검색 요소를 찾을 수 없습니다.');
        // 재시도
        setTimeout(initSearch, 100);
        return;
    }

    // 검색 기능 (디바운싱 적용)
    searchInput.addEventListener('input', function (e) {
        const value = e.target.value.trim();
        currentSearchTerm = value;
        window.currentOcrQuestion = null; // 직접 입력: 입력한 문장을 기준으로 줄 세움

        // 지우기 버튼 표시/숨김
        if (currentSearchTerm) {
            clearSearchBtn.classList.add('show');
        } else {
            clearSearchBtn.classList.remove('show');
        }

        // 이전 검색 요청 취소 (searchWorker 사용 시)
        if (currentSearchRequestId && searchWorker) {
            searchWorker.postMessage({
                type: 'cancel',
                id: currentSearchRequestId
            });
            currentSearchRequestId = null;
        }

        // 디바운싱: 300ms 지연
        if (debounceTimer) {
            clearTimeout(debounceTimer);
        }

        debounceTimer = setTimeout(() => {
            displayedCount = 0; // 검색어 변경 시 리셋
            performSearch();
        }, 300);

        // 문제를 통째로 입력했는데(물음표로 끝나거나 10자 이상) 족보에 같은 문제가 없으면 AI에게 자동으로 묻는다.
        // 타이핑이 끝나고 1초 기다린 뒤에만 (글자마다 부르지 않도록)
        if (aiTypeTimer) clearTimeout(aiTypeTimer);
        aiTypeTimer = setTimeout(() => {
            const q = searchInput.value.trim();
            if (!q || !aiModeOn) return;
            const compactLen = q.replace(/\s/g, '').length;
            const looksLikeQuestion = /[?？]$/.test(q) || compactLen >= 10;
            // 족보 결과가 하나도 없으면 짧은 검색어("정장 기본색")라도 AI에게 묻는다
            const noResults = allFilteredResults.length === 0 && compactLen >= 4;
            if (!looksLikeQuestion && !noResults) { console.log('[AI] 자동 질문 안 함: 검색어가 짧고 족보 결과가 있음'); return; }
            if (looksGarbled(q)) { console.log('[AI] 자동 질문 안 함: 글이 깨져 보임'); return; }
            if (!noResults && jokboHasQuestion(q, allFilteredResults, {})) { console.log('[AI] 자동 질문 안 함: 족보에 같은 문제가 있음'); return; }
            askAi({ question: q, choices: {} });
        }, 1300);
    });

    // 지우기 버튼 클릭 이벤트
    clearSearchBtn.addEventListener('click', function () {
        clearSearchInput();
    });
}

// 검색어 지우기 함수
function clearSearchInput() {
    if (!searchInput || !clearSearchBtn) return;
    searchInput.value = '';
    currentSearchTerm = '';
    clearSearchBtn.classList.remove('show');
    displayedCount = 0;
    performSearch();
    searchInput.focus();
}

// 페이지 로드 시 모든 기능 초기화
function initAll() {
    initEventListeners();
    initSearch();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAll);
} else {
    initAll();
}

// 낱말 점수로 찾은 후보 위쪽 50개를 '화면 문제 전체와 얼마나 같은 문장인가'로 다시 줄 세운다.
// 낱말 점수는 흔한 낱말을 여럿 품은 긴 문제나 답 칸에 낱말이 든 문제를 위로 올려, 같은 문제가 1등이 아닐 때가 있었다.
// 족보 답이 화면 보기 중에 있으면 더 위로. 기준 문장이 짧으면(10글자 미만, 직접 친 짧은 검색어) 예전 순서 그대로.
function rerankByWholeQuestion(results) {
    const sim = window.QplayCollect && window.QplayCollect.questionSimilarity;
    const ref = window.currentOcrQuestion;
    const refQ = stripQuizTail((ref && ref.question) || currentSearchTerm || '');
    if (!sim || results.length < 2 || refQ.replace(/[^0-9A-Za-z가-힣]/g, '').length < 10) return results;
    const choices = (ref && ref.choices) || {};
    const hasChoices = Object.keys(choices).length >= 2;
    const head = results.slice(0, 50).map((r, i) => {
        let s = sim(refQ, stripQuizTail(r.question));
        if (hasChoices && answerInChoices(r.answer, choices, sim)) s += 15;
        return { r, s, i };
    });
    head.sort((a, b) => b.s - a.s || a.i - b.i);
    if (head[0].i !== 0) console.log('[검색] 문장 유사도로 순서 바꿈:', head.slice(0, 3).map(x => `${Math.round(x.s)} ${x.r.question.slice(0, 30)}`));
    return head.map(x => ({ ...x.r, wholeSim: Math.round(x.s) })).concat(results.slice(50));
}

function performSearch(resetDisplay = false) {
    const resultsDiv = document.getElementById('results');

    if (!currentSearchTerm) {
        const totalCount = selectedSheet
            ? questionsData.filter(item => item.sheet === selectedSheet).length
            : questionsData.length;

        resultsDiv.innerHTML =
            `<div class="results-count">총 ${totalCount}개의 문제가 로드되었습니다. ${selectedSheet ? `(카테고리: ${selectedSheet})` : ''} 검색어를 입력하여 검색해보세요.</div>`;
        allFilteredResults = [];
        displayedCount = 0;
        return;
    }

    if (questionsData.length === 0) {
        resultsDiv.innerHTML = '<div class="no-results">데이터가 로드되지 않았습니다.</div>';
        allFilteredResults = [];
        displayedCount = 0;
        return;
    }

    // 검색 수행 (선택된 카테고리만) - 검색어가 변경되었거나 리셋 요청 시에만 재검색
    // 사용자가 직접 입력한 검색어는 조사 제거 없이 그대로 사용
    // 공백으로 구분된 단어들을 키워드로 사용
    const keywords = tokenizeSearchTerm(currentSearchTerm);
    const forceFlexibleMatching = shouldForceFlexibleMatching(currentSearchTerm, keywords);

    if ((resetDisplay || displayedCount === 0) && presetSearchResults) {
        // 보기 역추적 결과는 키워드 검색 없이 그대로 표시
        allFilteredResults = presetSearchResults;
        presetSearchResults = null;
        displayedCount = 0;
    } else if (resetDisplay || displayedCount === 0) {
        let filtered = questionsData.filter(item => {
            // 선택된 시트인지 확인
            if (selectedSheet && item.sheet !== selectedSheet) {
                return false;
            }

            // 검색어가 없으면 검색하지 않음
            if (!currentSearchTerm || currentSearchTerm.trim().length === 0) {
                return false;
            }

            // 키워드 기반 검색 (키워드가 1개 이상일 때 사용)
            if (keywords.length >= 1) {
                return searchByKeywords(
                    keywords,
                    item.question,
                    item.answer,
                    autoJokboEnabled || forceFlexibleMatching
                );
            }

            // 키워드가 없으면 검색하지 않음
            return false;
        });

        // 자동족보 모드일 때 일치도 점수로 정렬
        if (autoJokboEnabled && keywords.length > 0) {
            // 가중치 적용 버전 사용 (선택지 키워드가 있는 경우)
            // 전역 변수가 있고 유효한지 확인
            const useWeightedScore = window.currentQuestionKeywords &&
                Array.isArray(window.currentQuestionKeywords) &&
                window.currentChoiceKeywords &&
                Array.isArray(window.currentChoiceKeywords) &&
                window.currentChoiceKeywords.length > 0;

            filtered = filtered.map(item => {
                const matchScore = useWeightedScore
                    ? calculateMatchScoreWithWeights(
                        window.currentQuestionKeywords,
                        window.currentChoiceKeywords,
                        item.question,
                        item.answer
                    )
                    : calculateMatchScore(keywords, item.question, item.answer);

                return {
                    ...item,
                    matchScore
                };
            }).sort((a, b) => {
                // 일치도 점수가 높은 순으로 정렬
                return b.matchScore - a.matchScore;
            });

            // Margin 필터링: 낮은 확신도 결과 제거
            // 첫 번째와 두 번째 결과의 점수 차이가 너무 작으면 낮은 확신도 결과 제거
            if (filtered.length > 1) {
                const topScore = filtered[0]?.matchScore ?? 0;
                const secondScore = filtered[1]?.matchScore ?? 0;
                const margin = topScore - secondScore;
                const marginThreshold = topScore * 0.1; // 상위 점수의 10% 이상 차이

                // Margin이 너무 작고, 상위 결과의 점수가 낮으면 낮은 확신도 결과 제거
                if (margin < marginThreshold && topScore < 50) {
                    // 상위 결과만 유지 (점수가 비슷한 결과 제거)
                    const minScore = topScore * 0.7; // 상위 점수의 70% 이상
                    filtered = filtered.filter(item => (item.matchScore ?? 0) >= minScore);
                }
            }
        }

        allFilteredResults = rerankByWholeQuestion(filtered);
        displayedCount = 0;
    }

    if (allFilteredResults.length === 0) {
        resultsDiv.innerHTML = '<div class="no-results">검색 결과가 없습니다.'
            + '</div>';
        return;
    }

    // 검색 결과가 있을 때 자동 캡처 중지 (단, 중단없이 체크박스가 체크되어 있으면 중지하지 않음)
    if (allFilteredResults.length > 0 && isAutoCaptureMode && displayedCount === 0) {
        // 중단없이 체크박스가 체크되어 있으면 자동 캡처 계속
        const shouldContinue = cameraContinueCheckbox && cameraContinueCheckbox.checked;
        if (!shouldContinue) {
            stopAutoCapture();
            showNotification('검색 결과를 찾았습니다. 자동 캡처가 중지되었습니다.');
        }
    }

    // 표시할 개수 계산
    const startIndex = displayedCount;
    const toDisplay = Math.min(maxResults, allFilteredResults.length - displayedCount);
    const itemsToRender = allFilteredResults.slice(startIndex, startIndex + toDisplay);
    const isFirstLoad = startIndex === 0;

    // 결과 표시
    let html = '';

    // 처음 로드하는 경우에만 카운트 표시
    if (isFirstLoad) {
        html = `<div class="results-count">검색 결과: ${allFilteredResults.length}개`;
        if (selectedSheet) {
            html += ` (카테고리: ${selectedSheet})`;
        }
        html += `</div>`;
    }

    itemsToRender.forEach(item => {
        // 문제 텍스트에서 불필요한 문구 제거
        let questionText = item.question
            .replace(/\[문제\s*\d+\]|\[문제\]|\[\d+\]/g, '') // [문제], [문제 1], [1] 등 제거
            .replace(/일반\s*상식(에\s*관한\s*)?(문제입니다|문제이다)\.?\s*/gi, '') // 일반 상식 관련 문구 제거
            .trim();

        // 특정 카테고리: 물음표 뒤의 텍스트를 답변에 합치기
        let fullAnswer = item.answer;
        const categoriesToProcess = ['올라올라(꼬로록)', '꽁꽁', 'ox,xo', '가로세로'];
        if (categoriesToProcess.includes(item.sheet)) {
            const questionMarkIndex = questionText.indexOf('?');
            if (questionMarkIndex !== -1) {
                // 물음표 뒤의 텍스트 추출
                const afterQuestion = questionText.substring(questionMarkIndex + 1).trim();
                if (afterQuestion.length > 0) {
                    // 물음표까지만 문제로 표시
                    questionText = questionText.substring(0, questionMarkIndex + 1).trim();
                    // 전체 답 = 물음표 뒤 텍스트 + 저장된 답
                    fullAnswer = afterQuestion + item.answer;
                }
            }
        }

        // 키워드 기반 하이라이트 (각 키워드를 개별적으로 하이라이트)
        const highlightedQuestion = highlightTextWithKeywords(questionText, keywords.length > 0 ? keywords : [currentSearchTerm]);
        const highlightedAnswer = highlightTextWithKeywords(fullAnswer, keywords.length > 0 ? keywords : [currentSearchTerm]);
        const answerEscaped = escapeHtml(fullAnswer);

        // 🚩 오답 신고 버튼 (이 답이 틀렸을 때 누른다)
        const flagBtnHtml = buildFlagButtonHtml(item.sheet || '', questionText, fullAnswer);

        html += `
                    <div class="result-item" data-answer="${answerEscaped.replace(/"/g, '&quot;')}">
                        ${flagBtnHtml}
                        <div class="result-sheet">
                            <span class="sheet-tag">${escapeHtml(item.sheet || '알 수 없음')}</span>${item.collected ? '<span class="sheet-tag collected-tag" title="이 브라우저에서 직접 모은 문제">📥 내가 모은 문제</span>' : ''}${item.shared ? '<span class="sheet-tag collected-tag" title="다른 사용자가 최근 정답 화면에서 모은 문제 (밤에 족보에 정식으로 들어가기 전)">🆕 최근 수집</span>' : ''}${item.choiceFallback ? '<span class="sheet-tag collected-tag" title="문제가 가려져 보기로 찾은 결과">🔎 보기로 찾음</span>' : ''}
                        </div>
                        <div class="result-question">${highlightedQuestion}</div>
                        <div class="result-answer">${highlightedAnswer}</div>
                    </div>
                `;
    });

    displayedCount += toDisplay;

    // 더 보기 버튼 추가
    if (displayedCount < allFilteredResults.length) {
        html += `<button class="load-more-btn" onclick="loadMoreResults()">더 보기 (${allFilteredResults.length - displayedCount}개 남음)</button>`;
    }

    // 기존 결과에 추가하거나 새로 렌더링
    if (isFirstLoad) {
        resultsDiv.innerHTML = html;
    } else {
        // 더 보기 버튼 제거 후 추가
        const loadMoreBtn = resultsDiv.querySelector('.load-more-btn');
        if (loadMoreBtn) {
            loadMoreBtn.remove();
        }
        resultsDiv.insertAdjacentHTML('beforeend', html);
    }

    // 자동복사 기능 (직접 입력해서 검색할 때) - 첫 번째 결과만 복사.
    // 화면 인식(📷)으로 검색할 때는 processOCRResult가 '같은 문제'일 때만 복사한다
    if (autoCopyEnabled && selectedSheet === "꽁꽁" && allFilteredResults.length > 0 && isFirstLoad && !suppressSearchAutoCopy) {
        const firstAnswer = cleanCopyAnswer(allFilteredResults[0].answer);
        // 렌더링 블로킹 방지를 위해 비동기 처리
        setTimeout(() => {
            copyToClipboard(firstAnswer).catch(() => {
                // 복사 실패 시 조용히 처리 (사용자 경험 방해 최소화)
            });
        }, 0);
    }
}

// 더 보기 버튼 함수
function loadMoreResults() {
    performSearch(false);
}

// 텍스트 하이라이트 (단일 검색어)
function highlightText(text, searchTerm) {
    if (!searchTerm) return escapeHtml(text);

    const regex = new RegExp(`(${escapeRegex(searchTerm)})`, 'gi');
    return escapeHtml(text).replace(regex, '<span class="highlight">$1</span>');
}

// 키워드 기반 텍스트 하이라이트 (여러 키워드를 개별적으로 하이라이트)
function highlightTextWithKeywords(text, keywords) {
    if (!text || !keywords || keywords.length === 0) return escapeHtml(text);

    let highlightedText = escapeHtml(text);
    const textLower = text.toLowerCase();

    // 각 키워드를 하이라이트 (긴 키워드부터 처리하여 중첩 방지)
    const sortedKeywords = [...keywords].sort((a, b) => b.length - a.length);

    sortedKeywords.forEach(keyword => {
        if (!keyword || keyword.trim().length === 0) return;

        const keywordLower = keyword.toLowerCase();
        const escapedKeyword = escapeRegex(keyword);

        // 1. 정확한 단어 단위 매칭 시도 (공백으로 구분된 단어)
        const wordRegex = new RegExp(`(^|\\s)(${escapedKeyword})(\\s|$)`, 'gi');
        const hasWordMatch = wordRegex.test(textLower);

        if (hasWordMatch) {
            // 단어 단위로 하이라이트
            highlightedText = highlightedText.replace(wordRegex, (match, before, keywordMatch, after) => {
                // 이미 하이라이트된 부분은 건너뛰기
                if (before.includes('<span') || keywordMatch.includes('<span')) {
                    return match;
                }
                return `${before}<span class="highlight">${keywordMatch}</span>${after}`;
            });
        } else {
            // 2. 단어 단위 매칭이 없으면 공백 제거 버전으로 확인
            const textNoSpace = textLower.replace(/\s+/g, '');
            const keywordNoSpace = keywordLower.replace(/\s+/g, '');

            if (textNoSpace.includes(keywordNoSpace)) {
                // 원본 텍스트에서 키워드가 포함된 부분 찾기 (공백 무시)
                // 간단하게 키워드 자체를 하이라이트 (공백 포함 가능)
                const simpleRegex = new RegExp(`(${escapedKeyword})`, 'gi');
                if (!highlightedText.toLowerCase().includes(`<span class="highlight">${keywordLower}</span>`)) {
                    highlightedText = highlightedText.replace(simpleRegex, '<span class="highlight">$1</span>');
                }
            }
        }
    });

    return highlightedText;
}

// HTML 이스케이프
function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// 정규식 이스케이프
function escapeRegex(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ===== 오답 신고 (🚩) =====
// 검색 결과에서 틀린 답을 보면 카드의 🚩 버튼으로 신고한다. 저장은 api/report.js (collect.js와 같은 Supabase).
// 같은 문제 재신고는 localStorage(qplay:reported)로 막고, 서버도 (cat,질문) pending 중복을 거른다.
const REPORT_ENDPOINT = 'https://qplay-search.vercel.app/api/report';
const REPORTED_KEY = 'qplay:reported';
const REPORT_CLIENT_KEY = 'qplay:client-id'; // 수집기(choice-collector.js)와 같은 client id를 공유한다

function reportCompact(s) { return String(s || '').replace(/[^0-9A-Za-z가-힣]/g, ''); }

// 이 브라우저의 client id (수집기와 공유). 없으면 만들어 저장.
function reportClientId() {
    try {
        let id = localStorage.getItem(REPORT_CLIENT_KEY);
        if (!id) {
            id = (window.crypto && crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2)) + '';
            localStorage.setItem(REPORT_CLIENT_KEY, id);
        }
        return id;
    } catch (e) { return ''; }
}

// '카테고리compact|질문compact' — 재신고 방지용 키
function reportKeyFor(cat, question) { return reportCompact(cat) + '|' + reportCompact(question); }

function readReportedSet() {
    try { return new Set(JSON.parse(localStorage.getItem(REPORTED_KEY) || '[]')); } catch (e) { return new Set(); }
}
function isReported(key) { return readReportedSet().has(key); }
function markReported(key) {
    try {
        const set = readReportedSet();
        set.add(key);
        localStorage.setItem(REPORTED_KEY, JSON.stringify([...set].slice(-500))); // 최근 500개만 유지
    } catch (e) { /* 저장 불가(사생활 보호 모드 등) */ }
}

// escapeHtml은 따옴표를 바꾸지 않으므로 속성값엔 "만 한 번 더 바꿔 준다
function attrEscape(s) { return escapeHtml(String(s == null ? '' : s)).replace(/"/g, '&quot;'); }

// 결과 카드 우상단에 들어갈 🚩 신고 버튼 HTML
function buildFlagButtonHtml(cat, question, answer) {
    const key = reportKeyFor(cat, question);
    const done = isReported(key);
    return `<button type="button" class="flag-btn${done ? ' flagged' : ''}"`
        + ` data-cat="${attrEscape(cat)}" data-q="${attrEscape(question)}" data-a="${attrEscape(answer)}" data-key="${attrEscape(key)}"`
        + ` title="${done ? '신고한 문제예요' : '이 답이 틀렸나요? 신고하기'}" aria-label="오답 신고">`
        + `${done ? '✓ 신고됨' : '🚩'}</button>`;
}

// 같은 문제의 모든 카드 버튼을 '신고됨'으로 바꾼다 (중복 표시 대비)
function markFlagButtonsDone(key) {
    document.querySelectorAll('.flag-btn').forEach(b => {
        if (b.getAttribute('data-key') === key && !b.classList.contains('flagged')) {
            b.classList.add('flagged');
            b.textContent = '✓ 신고됨';
            b.title = '신고한 문제예요';
        }
    });
}

// 🚩 버튼 눌렀을 때: 서버로 신고 보내고 버튼을 '신고됨'으로 바꾼다
async function submitWrongAnswerReport(btn) {
    if (!btn || btn.classList.contains('flagged') || btn.dataset.sending === '1') return;
    const cat = btn.getAttribute('data-cat') || '';
    const question = btn.getAttribute('data-q') || '';
    const answer = btn.getAttribute('data-a') || '';
    const key = btn.getAttribute('data-key') || reportKeyFor(cat, question);
    btn.dataset.sending = '1';
    try {
        const res = await fetch(REPORT_ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ cat, question, answer, client: reportClientId() })
        });
        delete btn.dataset.sending;
        if (res.ok) {
            markReported(key);
            markFlagButtonsDone(key);
            showNotification('🚩 신고했어요. 확인해서 고칠게요!');
        } else {
            showNotification('신고 전송에 실패했어요. 잠시 후 다시 시도해주세요.');
        }
    } catch (e) {
        delete btn.dataset.sending;
        showNotification('신고 전송에 실패했어요. 인터넷 연결을 확인해주세요.');
    }
}

// 카테고리 필터 UI 생성
function createCategoryFilters() {
    const categorySelect = document.getElementById('categorySelect');
    const categorySection = document.getElementById('categorySection');
    const reportCategory = document.getElementById('reportCategory'); // 제보 모달 카테고리

    if (!categorySelect) {
        console.warn('categorySelect 요소를 찾을 수 없습니다.');
        return;
    }

    categorySelect.innerHTML = '';
    if (reportCategory) {
        reportCategory.innerHTML = '<option value="">카테고리를 선택하세요</option>';
    }

    // 기본 선택값이 없으면 첫 번째 시트 선택
    if (!selectedSheet && allSheetNames.length > 0) {
        selectedSheet = allSheetNames[0];
    }

    // 옵션 추가
    allSheetNames.forEach(sheetName => {
        // 메인 카테고리 필터 옵션
        const option = document.createElement('option');
        option.value = sheetName;
        option.textContent = sheetName;
        if (selectedSheet === sheetName) {
            option.selected = true;
        }
        categorySelect.appendChild(option);

        // 제보 모달 카테고리 옵션 추가
        if (reportCategory) {
            const reportOption = document.createElement('option');
            reportOption.value = sheetName;
            reportOption.textContent = sheetName;
            reportCategory.appendChild(reportOption);
        }
    });

    // 드롭다운 활성화
    categorySelect.disabled = false;

    // categorySection이 존재할 때만 active 클래스 추가
    if (categorySection) {
        categorySection.classList.add('active');
    }

    // 변경 이벤트 리스너
    categorySelect.onchange = function (e) {
        selectCategory(e.target.value);
    };
}

// 카테고리 선택 (단일 선택, 지연 로딩 적용)
async function selectCategory(sheetName) {
    selectedSheet = sheetName;
    displayedCount = 0; // 리셋

    // 카테고리 변경 시 데이터 로드 (콜백 함수 호출)
    if (window.onCategoryChange) {
        await window.onCategoryChange(sheetName);
    } else {
        // 콜백 없으면 직접 검색 수행
        performSearch(true);
    }
}

// 사용방법 모달 기능
const helpModalOverlay = document.getElementById('helpModalOverlay');
const helpModal = document.getElementById('helpModal');
const helpBtn = document.getElementById('helpBtn');
const helpModalClose = document.getElementById('helpModalClose');

// 사용방법 모달 열기
function openHelpModal() {
    if (helpModal && helpModalOverlay) {
        helpModalOverlay.classList.add('show');
        helpModal.classList.add('show');
    }
}

// 사용방법 모달 닫기
function closeHelpModal() {
    if (helpModal && helpModalOverlay) {
        helpModal.classList.remove('show');
        helpModalOverlay.classList.remove('show');
    }
}

// 이벤트 리스너
if (helpBtn) {
    helpBtn.addEventListener('click', openHelpModal);
}

if (helpModalClose) {
    helpModalClose.addEventListener('click', closeHelpModal);
}

// 배경 클릭 시 닫기
if (helpModalOverlay) {
    helpModalOverlay.addEventListener('click', closeHelpModal);
}

// ============================================
// 문제 제보 모달 기능
// ============================================
const reportModalOverlay = document.getElementById('reportModalOverlay');
const reportModal = document.getElementById('reportModal');
const reportBtn = document.getElementById('reportBtn');
const reportModalClose = document.getElementById('reportModalClose');
const reportForm = document.getElementById('reportForm');
const reportBtnCancel = document.getElementById('reportBtnCancel');
const imageInput = document.getElementById('imageInput');
const imageDropZone = document.getElementById('imageDropZone');
const imagePreview = document.getElementById('imagePreview');
const successMessage = document.getElementById('reportSuccessMessage');

// 문제 제보 모달 열기
function openReportModal() {
    if (reportModal && reportModalOverlay) {
        reportModalOverlay.classList.add('show');
        reportModal.classList.add('show');
        successMessage.classList.remove('show');
        reportForm.style.display = 'flex';
    }
}

// 문제 제보 모달 닫기
function closeReportModal() {
    if (reportModal && reportModalOverlay) {
        reportModal.classList.remove('show');
        reportModalOverlay.classList.remove('show');
    }
}

// 제보 폼 초기화
function resetReportForm() {
    reportForm.reset();
    imagePreview.innerHTML = '';
    imageDropZone.classList.remove('has-image');
    successMessage.classList.remove('show');
    reportForm.style.display = 'flex';
}

// 카테고리 드롭다운 설정
function setupReportCategoryDropdown() {
    const categorySelect = document.getElementById('reportCategory');
    if (!categorySelect) return;

    // 카테고리 이름 매핑
    const categoryNameMap = {
        'garoseseo': '가로세로',
        'kkong': '꽁꽁',
        'ollaolla': '올라올라',
        'ox_xo': '오엑'
    };

    // 기존 allSheetNames 사용 (페이지 로드 후 설정됨)
    if (typeof allSheetNames !== 'undefined' && allSheetNames.length > 0) {
        allSheetNames.forEach(categoryName => {
            const option = document.createElement('option');
            option.value = categoryName;
            option.textContent = categoryNameMap[categoryName] || categoryName;
            categorySelect.appendChild(option);
        });
    } else {
        // 기본 카테고리 설정 (데이터 로드 안 됨)
        const defaultCategories = ['garoseseo', 'kkong', 'ollaolla', 'ox_xo'];
        defaultCategories.forEach(categoryName => {
            const option = document.createElement('option');
            option.value = categoryName;
            option.textContent = categoryNameMap[categoryName] || categoryName;
            categorySelect.appendChild(option);
        });
    }
}

// 페이지 로드 후 카테고리 설정
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setupReportCategoryDropdown);
} else {
    setupReportCategoryDropdown();
}

// 이미지 표시
function displayImage(file) {
    const reader = new FileReader();
    reader.onload = function (e) {
        imagePreview.innerHTML = `
                    <img src="${e.target.result}" class="report-image-preview" alt="Preview">
                    <button type="button" class="report-image-remove" id="removeImageBtn">이미지 제거</button>
                `;
        imageDropZone.classList.add('has-image');

        // 이미지 제거 버튼 이벤트
        document.getElementById('removeImageBtn').addEventListener('click', function (e) {
            e.preventDefault();
            imageInput.value = '';
            imagePreview.innerHTML = '';
            imageDropZone.classList.remove('has-image');
        });
    };
    reader.readAsDataURL(file);
}

// 이벤트 리스너
if (reportBtn) {
    reportBtn.addEventListener('click', openReportModal);
}

if (reportModalClose) {
    reportModalClose.addEventListener('click', closeReportModal);
}

if (reportBtnCancel) {
    reportBtnCancel.addEventListener('click', function (e) {
        e.preventDefault();
        closeReportModal();
    });
}

// 배경 클릭 시 닫기
if (reportModalOverlay) {
    reportModalOverlay.addEventListener('click', closeReportModal);
}

// 파일 입력 이벤트
if (imageInput) {
    imageInput.addEventListener('change', function (e) {
        if (e.target.files && e.target.files[0]) {
            displayImage(e.target.files[0]);
        }
    });
}

// 드래그 & 드롭
if (imageDropZone) {
    imageDropZone.addEventListener('click', function () {
        imageInput.click();
    });

    imageDropZone.addEventListener('dragover', function (e) {
        e.preventDefault();
        imageDropZone.style.borderColor = '#e74c3c';
        imageDropZone.style.background = '#ffe8e5';
    });

    imageDropZone.addEventListener('dragleave', function (e) {
        e.preventDefault();
        imageDropZone.style.borderColor = '#ddd';
        imageDropZone.style.background = '#fafafa';
    });

    imageDropZone.addEventListener('drop', function (e) {
        e.preventDefault();
        imageDropZone.style.borderColor = '#ddd';
        imageDropZone.style.background = '#fafafa';

        if (e.dataTransfer.files && e.dataTransfer.files[0]) {
            const file = e.dataTransfer.files[0];
            if (file.type.startsWith('image/')) {
                imageInput.files = e.dataTransfer.files;
                displayImage(file);
            } else {
                alert('이미지 파일만 업로드할 수 있습니다.');
            }
        }
    });
}

// 클립보드에서 이미지 붙여넣기
if (reportForm) {
    reportForm.addEventListener('paste', function (e) {
        const items = e.clipboardData.items;
        for (let i = 0; i < items.length; i++) {
            if (items[i].type.indexOf('image') !== -1) {
                const file = items[i].getAsFile();
                displayImage(file);
                // 파일 input에 할당 (FileList처럼 동작하도록)
                const dataTransfer = new DataTransfer();
                dataTransfer.items.add(file);
                imageInput.files = dataTransfer.files;
                break;
            }
        }
    });
}

// 폼 제출
if (reportForm) {
    reportForm.addEventListener('submit', async function (e) {
        e.preventDefault();

        const category = document.getElementById('reportCategory').value;
        const description = document.getElementById('reportDescription').value;
        const imageFile = imageInput.files[0];

        // 제출 버튼 비활성화
        const submitBtn = document.getElementById('reportBtnSubmit');
        const originalText = submitBtn.textContent;
        submitBtn.disabled = true;
        submitBtn.textContent = '전송 중...';

        try {
            let imageUrl = null;

            // 이미지가 있으면 먼저 업로드
            if (imageFile) {
                // base64로 변환
                const reader = new FileReader();
                imageUrl = await new Promise((resolve, reject) => {
                    reader.onload = (e) => {
                        resolve(e.target.result);
                    };
                    reader.onerror = reject;
                    reader.readAsDataURL(imageFile);
                });
            }

            // Discord 웹훅 URL
            const DISCORD_WEBHOOK = 'https://discordapp.com/api/webhooks/1456287573365227582/tcHV62OGRYho5kNYZ1TLMdR4RwxM3He0TtnVOGH0k-cO-bKfUylnrZonGeOpKOi67zBW';

            // Discord 메시지 포맷 (Embed)
            const discordMessage = {
                content: '📋 새로운 문제가 제보되었습니다!',
                embeds: [
                    {
                        title: '🐛 문제 제보',
                        description: description,
                        color: 16711680, // 빨간색
                        fields: [
                            {
                                name: '� 카테고리',
                                value: category,
                                inline: true
                            },
                            {
                                name: '�📅 시간',
                                value: new Date().toLocaleString('ko-KR'),
                                inline: true
                            },
                            {
                                name: '🖼️ 이미지',
                                value: imageFile ? '✅ 첨부됨' : '❌ 없음',
                                inline: true
                            }
                        ],
                        thumbnail: imageUrl ? { url: imageUrl } : undefined,
                        footer: {
                            text: '그깽 족보 제보 시스템'
                        }
                    }
                ]
            };

            // Discord로 전송
            const response = await fetch(DISCORD_WEBHOOK, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(discordMessage)
            });

            // Discord webhook은 성공 시 204 No Content를 반환할 수 있음
            if (!response.ok && response.status !== 204) {
                throw new Error('Discord 전송 실패: ' + response.status);
            }

            // 로컬스토리지에도 저장 (백업)
            const reportData = {
                category: category,
                description: description,
                hasImage: !!imageFile,
                timestamp: new Date().toISOString()
            };
            console.log('제보 데이터:', reportData);

            let reports = JSON.parse(localStorage.getItem('qplayReports') || '[]');
            reports.push(reportData);
            localStorage.setItem('qplayReports', JSON.stringify(reports));

            // 성공 메시지 표시
            reportForm.style.display = 'none';
            successMessage.classList.add('show');

            // 2초 후 모달 닫기
            setTimeout(() => {
                closeReportModal();
                resetReportForm();
                submitBtn.disabled = false;
                submitBtn.textContent = originalText;
            }, 2000);

        } catch (error) {
            console.error('제보 전송 실패:', error);
            alert('제보 전송에 실패했습니다. 다시 시도해주세요.');
            submitBtn.disabled = false;
            submitBtn.textContent = originalText;
        }
    });
}

// 팝업 모드 버튼 이벤트 리스너
document.addEventListener('DOMContentLoaded', function () {
    const popupModeBtn = document.getElementById('popupModeBtn');

    if (popupModeBtn) {
        popupModeBtn.addEventListener('click', function () {
            // 새 창으로 심플 모드 열기
            const width = 800;
            const height = 600;
            const left = (screen.width - width) / 2;
            const top = (screen.height - height) / 2;

            const features = `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes,status=yes`;

            window.open('simple.html', 'QplaySimpleMode', features);
        });
    }
});


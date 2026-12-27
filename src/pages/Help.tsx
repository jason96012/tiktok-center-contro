import React, { useState } from 'react';
import { useStore } from '../lib/store.js';
import { Button, Card, PageHeader, Steps, Tag } from '../components/ui.js';
import { isDesktop } from '../lib/api.js';

const FAQ = [
  {
    q: '需要會寫程式嗎？',
    a: '完全不需要。安裝程式會自動處理所有環境，你只要輸入 TikTok 帳號、貼上圖層網址，之後每天按「開始直播助手」就好。'
  },
  {
    q: '一定要有 YouTube API 金鑰嗎？',
    a: '不一定。沒有金鑰時觀眾仍可以「貼上 YouTube 影片網址」點歌，只是不能用「點歌 晴天」這種關鍵字搜尋。金鑰是免費的，大約 3 分鐘可以申請完成。'
  },
  {
    q: '「Google 小姐」的聲音要怎麼來？',
    a: '在「語音朗讀 → 取得金鑰」設定 Google Cloud Text-to-Speech 金鑰，然後選擇「Google 雲端女聲（台灣中文）」。沒有金鑰時會使用 Windows 或瀏覽器內建語音，聲音比較機械，但完全免費。'
  },
  {
    q: '觀眾進場動畫為什麼不是每個人都有？',
    a: 'TikTok 本身不會推送「每一位」觀眾的進場事件，平台只提供部分進場通知。這是平台限制，任何工具都一樣。我們不會假裝可以 100% 抓到所有人。'
  },
  {
    q: '可以用在 TikTok LIVE Studio 嗎？',
    a: '可以。LIVE Studio 沒有對外自動設定介面，所以要手動「新增來源 → 瀏覽器」並貼上我們提供的圖層網址（在「直播圖層管理」頁有一鍵複製）。'
  },
  {
    q: '直播中播放音樂會有版權問題嗎？',
    a: '公開播放音樂涉及授權，請自行確認你使用的音樂符合平台與著作權規定。本程式使用 YouTube 官方播放器，不會繞過廣告、DRM 或任何存取限制。'
  },
  {
    q: '電腦關機後設定會不見嗎？',
    a: '不會。所有設定都會自動儲存在你的使用者資料夾，並在每次啟動時自動備份。也可以在「系統設定 → 資料與備份」手動備份或還原。'
  },
  {
    q: '程式會不會把金鑰或觀眾資料傳出去？',
    a: '不會。金鑰以 Windows 憑證機制加密保存在這台電腦；本機服務只監聽 127.0.0.1，不會對外開放；診斷報告匯出前會自動遮蔽敏感資料。'
  }
];

export default function HelpPage(): JSX.Element {
  const { navigate, settings } = useStore();
  const [open, setOpen] = useState<number | null>(0);

  return (
    <div>
      <PageHeader
        title="使用說明"
        description="從安裝到開播的完整教學。看不懂的地方，可以直接到「診斷與修復中心」按一鍵修復。"
        actions={
          <div className="flex gap-2">
            <Button size="sm" onClick={() => navigate('settings')}>前往系統設定</Button>
            <Button size="sm" onClick={() => navigate('diagnostics')}>診斷與修復</Button>
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="每天開播只要 3 步">
          <Steps
            steps={[
              '打開「TikTok LIVE 智慧直播助手」（桌面捷徑）',
              '確認首頁狀態列的 TikTok、點歌、語音都是綠色（綠色＝正常）',
              '按下大型的「開始直播助手」按鈕，就開始自動運作'
            ]}
          />
          <div className="mt-4 rounded-xl border border-white/[0.07] bg-white/[0.03] p-3 text-[12.5px] leading-relaxed text-slate-400">
            直播結束後回到首頁按「停止直播助手」。關閉視窗時程式會縮到右下角系統匣，直播不會中斷。
          </div>
        </Card>

        <Card title="第一次設定（約 5 分鐘）">
          <Steps
            steps={[
              '輸入 TikTok 使用者名稱（不需 @、不需密碼）',
              '按「開始自動檢查」，確認帳號與開播狀態',
              '選擇 OBS Studio（可自動設定）或 TikTok LIVE Studio（手動貼網址）',
              '想用歌名點歌就貼上免費的 YouTube API 金鑰（可跳過）',
              '選擇語音，按「試聽」確認聲音',
              '測試動畫與語音，完成後進入控制台'
            ]}
          />
          <Button className="mt-3" onClick={() => void useStore.getState().patchSettings({ wizardCompleted: false })}>
            重新執行設定精靈
          </Button>
        </Card>
      </div>

      <Card title="觀眾可以用的指令" className="mt-6" description="觀眾在直播間留言即可，不需要安裝任何東西">
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {[
            ['點歌 晴天', '用歌名搜尋並加入點歌（需金鑰）'],
            ['點歌 周杰倫 晴天', '加上歌手名稱更精準'],
            ['點歌 https://youtu.be/...', '貼上 YouTube 影片網址點歌（不需金鑰）'],
            ['歌單', '查看目前待播歌曲'],
            ['現在播放', '查看目前播放的歌曲'],
            ['取消點歌', '取消自己剛剛的點歌'],
            ['切歌', '管理員限定：跳過目前歌曲']
          ].map(([command, description]) => (
            <div key={command} className="panel-tight p-3">
              <p className="font-mono text-[12.5px] text-brand-200">{command}</p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-slate-400">{description}</p>
            </div>
          ))}
        </div>
      </Card>

      <Card title="常見問題" className="mt-6">
        <ul className="divide-line">
          {FAQ.map((item, index) => (
            <li key={item.q} className="py-1">
              <button
                type="button"
                className="flex w-full items-center justify-between gap-3 py-2 text-left"
                onClick={() => setOpen(open === index ? null : index)}
                aria-expanded={open === index}
              >
                <span className="text-[13.5px] font-medium text-slate-200">{item.q}</span>
                <span className="text-slate-500">{open === index ? '−' : '+'}</span>
              </button>
              {open === index && <p className="pb-3 text-[12.5px] leading-relaxed text-slate-400">{item.a}</p>}
            </li>
          ))}
        </ul>
      </Card>

      <Card title="已知限制（誠實說明）" className="mt-6" description="這些是平台或技術上的限制，不是程式錯誤">
        <ul className="space-y-2 text-[12.5px] leading-relaxed text-slate-400">
          <li>
            <Tag tone="warn">TikTok</Tag> TikTok 沒有官方的即時事件 API，本程式使用公開的直播訊息來源（非官方）。
            TikTok 調整時可能暫時無法連線，屆時可用「模擬直播模式」測試，或等待更新。
          </li>
          <li>
            <Tag tone="warn">進場事件</Tag> 平台只推送部分觀眾的進場，無法保證 100% 偵測所有進場。
          </li>
          <li>
            <Tag tone="warn">YouTube</Tag> 關鍵字搜尋受每日免費配額限制（10,000 單位，一次搜尋約 100 單位）。
            額度用完後仍可貼網址點歌，隔天自動恢復。
          </li>
          <li>
            <Tag tone="warn">播放</Tag> 部分影片不允許嵌入或已被刪除，系統會自動跳過並記錄原因。
          </li>
          <li>
            <Tag tone="muted">LIVE Studio</Tag> 沒有自動設定介面，只能手動貼上圖層網址。
          </li>
          {isDesktop() && <li className="text-slate-500">安裝路徑與版本資訊可在「系統設定 → 關於與更新」查看。</li>}
        </ul>
        {settings?.simpleMode && (
          <p className="mt-3 text-[12px] text-slate-500">想看更完整的技術設定（事件規則、音訊路由、診斷），可切換為「進階模式」。</p>
        )}
      </Card>
    </div>
  );
}

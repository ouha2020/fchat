import { connection } from "next/server";
import { getPublicOperator } from "@/lib/publicOperator";
import Information, { type InformationCopy } from "../Information";

export const metadata = { title: "利用規約 · Family Chat" };

const copy: InformationCopy = {
  ja: {
    intro: "Family Chat は、招待された家族が連絡を取り合う無料のサービスです。テスト期間中は購入や有料契約の機能はありません。",
    sections: [
      ["利用できる方", "対象は12歳以上です。これはこのサービスの利用条件です。アカウント登録と家族の作成は招待を受けた18歳以上の方に限ります。成人のメンバーは家族コードで参加できます。"],
      ["12〜17歳の参加", "家族の作成者が保護者でもある場合に限り、保護者が説明を一緒に読み、同意して専用コードを発行します。年齢区分と保護者であることは自己申告です。呼び名を選んでも年齢や親子関係は確認できません。生年月日や証明書は求めません。"],
      ["投稿と招待", "招待コードは参加する本人にだけ渡してください。他の人の写真、声、居場所を送る前に、その人に確認してください。なりすまし、嫌がらせ、無断転載、他人のアカウントの使用や不正アクセスを禁止します。"],
      ["利用の停止と退会", "保護者はメンバー一覧から子どもを外して同意を撤回できます。一般メンバーはマイページの「プライバシーと安全」から退出できます。アカウント削除や家族の解散については、共有データへの影響を確認するため、運営者にご相談ください。"],
      ["サービスの中断と変更", "障害や保守で一時的に使えないことがあります。通知は遅れることがあるので、緊急の連絡には別の手段も使ってください。変更時にはこのページの版を更新し、必要な案内や同意の確認を行います。"],
    ],
  },
  zh: {
    intro: "Family Chat 是免费、邀请制的家庭沟通服务。测试期间没有购买、订阅或付费签约功能。",
    sections: [
      ["谁能使用", "本服务将最低使用年龄设为 12 岁。仅受邀且年满 18 岁的人可以注册和创建家庭。成年成员可凭家庭代码加入。"],
      ["12 至 17 岁如何加入", "家庭创建者同时是监护人时，才能与孩子一起阅读说明，确认同意并生成专用邀请码。年龄段和监护关系依靠本人声明。选择家庭称呼无法证明年龄或亲属关系。加入时无需提交生日和证件。"],
      ["分享与邀请", "邀请码只交给受邀本人。分享他人的照片、声音或位置前，请先征得对方同意。禁止冒充、骚扰、擅自转载、使用他人账号或未经授权访问。"],
      ["停止使用与退出", "监护人可以从成员列表中移除孩子，撤回同意。普通成员可以在个人页的「隐私与安全」中退出。注销账号或解散家庭可能影响共享资料，请联系运营方确认范围。"],
      ["服务中断与变更", "故障或维护期间服务可能暂停。通知可能延迟，紧急情况请同时使用其他联络方式。条款变更时将更新本页版本，按需要另行通知并确认同意。"],
    ],
  },
  en: {
    intro: "Family Chat is a free, invitation-only service for families. The pilot offers no purchases or paid subscriptions.",
    sections: [
      ["Who can join", "This service sets a minimum age of 12. Only invited adults aged 18 or over may register an account and create a family. Adult members can join using a family code."],
      ["Joining at ages 12 to 17", "A family creator who is also the child’s guardian reads the notices with the child, confirms consent and issues a special invitation code. Age and guardianship are self-declared. Choosing a family role does not verify either. Joining requires no birth date or identity document."],
      ["Posting and inviting", "Give a code only to its intended recipient. Get permission before sharing someone else’s photo, voice or location. Impersonation, harassment, unauthorized reposting, using another person’s account and unauthorized access are prohibited."],
      ["Leaving or stopping use", "Guardians can withdraw consent by removing the child from the member list. Regular members can leave under Privacy and safety in My profile. Contact the operator about account closure or dissolving a family to review how it affects shared data."],
      ["Availability and changes", "Maintenance or outages may interrupt service. Alerts can arrive late. Use another channel for urgent communication. When these terms change we will update the version on this page and provide notice or request consent as needed."],
    ],
  },
};

export default async function Page() {
  await connection();
  return <Information page="terms" copy={copy} operator={getPublicOperator()} />;
}
